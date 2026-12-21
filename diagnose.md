# Diagnose

Mode `diagnose`. For a Navigator that is already built and behaving badly on
live calls. Audit first, then symptom, cause and fix.

## Run the audit first

```
node audit-navigator.js --flow <bot flow id|name> --deep --navigator <dir>
```

It reads the published Navigator, its latest saved configuration, every routed
AVA's latest version, the wrapper flows and the inbound call flow, and reports
each finding as fail, warn or info with the fix. Where the fix is a
configuration change it writes the op to `audit/<slug>.v<n>.fix-ops.json`, ready
for `navigator-flow.js patch` ([design-build.md](design-build.md#change-a-published-navigator)).
`--config <file>` audits a saved configuration offline. It exits 1 on any fail.

Most symptoms below map to an audit finding. When callers have already used the
line, [monitor.md](monitor.md) shows what they actually said and how each session
ended.

| Symptom | Cause | Audit finding | Section |
| --- | --- | --- | --- |
| Caller hears the same question twice before speaking | Static greeting collides with the agentic question | `greeting-question` | [Double greeting](#double-greeting) |
| The AVA re-asks what the caller already said | No utterance passed through the three-link chain | `caller-words`, `wrapper-caller-request`, `start-context` | [Lost utterance](#lost-utterance) |
| Silence, then a disconnect on an error line | Unwired branches and empty apology lists | `unwired`, `apologies` | [Silent retries](#silent-retries) |
| "Connecting you to someone", then the call ends | A speak-only line promises a person | `speak-promises-person` | [Promised a person](#promised-a-person) |
| The AVA says it will transfer, then the call ends | Nothing transfers after an AVA escalates | `escalation-direct`, `wrapper-no-transfer`, `inbound-no-transfer` | [Escalation ends the call](#escalation-ends-the-call) |
| Caller is asked what they need a second time, sometimes for another brand | The Navigator routes to another Navigator | `nested-navigator` | [Nested Navigator](#nested-navigator) |
| A tuned AVA still sounds like the old one | The Navigator pins an older AVA version | `pin-behind` | [Stale pin](#stale-pin) |
| Where caller safety is in question, a caller in crisis hears a generic line | The Guardrails message has no crisis line | `guardrail-crisis` | [routed-avas.md](routed-avas.md#readiness-checks) |
| A retailer or a help desk reads out 911 or 988 | Safety numbers where callers' health or safety is not in question | `safety-numbers` | [routed-avas.md](routed-avas.md#readiness-checks) |
| "I already fixed that" | An edit saved in Architect but never published | `unpublished-save` | [Inspecting a live Navigator](#inspecting-a-live-navigator) |
| An intent reaches the wrong destination | Intent design | | [interrogate.md](interrogate.md) |
| Most calls hear nothing at all | The line or the inbound call flow | | [monitor.md](monitor.md) |

## Inspecting a live Navigator

Navigator bot flows **do not export to YAML**. An Architect export job for a
flow with `navigatorVirtualAgentEnabled: true` returns a bare `Failure` with no
message, even when the job is polled directly. Its configuration can be read
and published instead:

```
node navigator-flow.js read --flow <id|name> --out flows
node navigator-flow.js show --config flows/<slug>.v<n>.config.json
```

`read` saves the published configuration and, when it differs, the latest saved
one. Compare them deliberately: a saved-but-unpublished edit explains a great
many "I already fixed that" reports, and a publish from Architect would ship it.

One parsing trap when reading a configuration by hand: an unset field is not
absent. It appears with `config.emp` set. Treat `emp` as empty, or every unset
field reads as a populated object.

The **wrapper** bot flows a Navigator routes through are ordinary `BOT` flows
and export and import normally.

## Double greeting

**Symptom.** The caller hears "How can I help you today?" twice, back to back,
before saying anything.

**Cause.** The Agentic Ask for Intent generates its own opening question at
runtime. That question is not in the flow document, not in the draft, and not
configurable. A static Communicate action in front of it that *also* asks a
question produces two openings.

The default `greetingLine`, `"Hi, how can I help you today?"`, collides almost
word for word.

**How to confirm.** Search the flow configuration for the phrase. Finding it
**once** while the caller hears it twice is the proof: one occurrence is
stored, the other is generated at runtime. Do not keep hunting for a second
stored copy.

**Fix.** The `greeting` op: `{ "op": "greeting", "text": "Thanks for calling
Acme." }` or `{ "op": "greeting", "remove": true }`.

Check the inbound call flow too. It commonly has its own welcome, so a caller
can hear three openings before being asked anything.

## Lost utterance

**Symptom.** The caller explains what they need, gets routed correctly, and the
AVA opens by asking what they need. Routing is right; context is gone.

**Cause.** Intent capture and start context are separate mechanisms. Routing on
intent does not carry the words. Three links must all be present, and each
breaks differently:

| Link | Where | Breaks as | Fix |
| --- | --- | --- | --- |
| 1 | Navigator passes the utterance to the wrapper flow or AVA | Nothing to pass on | `callerWords` op |
| 2 | Wrapper passes it into the AVA call | Variable exists, binding empty | `wire-caller-request.js` |
| 3 | AVA declares somewhere to receive it | Value arrives, AVA ignores it | `bind-start-context.js` |

Note that `Call Bot Flow`'s **Input Text** is not this. Input Text seeds the
called flow with an utterance to classify; it does not populate an AVA's start
context. They are easy to confuse and fixing the wrong one changes nothing.
(`callerWords` sets it too only with `inputText: true`.)

When the flow writes a CCA schema, `caller_request` can also reach the AVA
through custom conversation attributes; the audit reports that as info, and a
start-context smoke turn confirms it.

### Link 1: Navigator to wrapper or AVA

The `callerWords` op sets `Session.LastCollectionUtterance`, the built-in
holding what the caller last said, on every Call Bot Flow action as
`Flow.CallerRequest`, and on every direct AVA call as `caller_request`. An AVA
call can only take inputs that existed when it was built; the op says which
AVAs lack `caller_request`, and those need Link 3 and a fresh route.

Verify by reading the **published** configuration back; the audit counts the
actions that carry it. All of them, or the ones missed will look like
intermittent failures.

### Link 2: wrapper to AVA

```
node wire-caller-request.js --from-navigator <navigator> [--apply] [--verify]
```

It exports each wrapper, declares `Flow.CallerRequest` as an input, binds the
AVA's `caller_request` and imports to the same flow id (an import job saves and
publishes). The binding is the trap it handles: **AVA inputs reject a direct
variable binding** and import fails with

```
Parameter 'variableToAssign' in 'ArchValueString.setVariable' is invalid ... CanBeVariable:false
```

They accept an **expression**, so the YAML binds through `exp:`, not `var:`:

```yaml
caller_request:
  exp: Flow.CallerRequest
```

Re-running `ava-bot-flow-builder` `apply` on a wrapper drops this binding; run
the script again after it.

### Link 3: the AVA

An AVA receives start context through the reserved `InputData` object type on
its `types` array. If an AVA has no `InputData` at all, it cannot receive
anything, and that is common: an AVA built before the Navigator usually has
none. `bind-start-context.js` adds the property and the instruction telling the
AVA what to do when it arrives. Start Context is **append-only** on a
ProductionReady AVA: adding works, renaming never does
([routed-avas.md](routed-avas.md)).

The instruction should say: do not greet, do not ask what they need, do not
make them repeat themselves; act on it straight away and ask only for what is
still missing. Say explicitly what to do when it is something the AVA cannot
help with. **Keep every AI-disclosure instruction intact**; suppressing the
greeting must not suppress the disclosure.

Publish each AVA as `ProductionReady` and expect **HTTP 429** on a bulk run;
the script retries and resumes. Then repin any direct route ([Stale pin](#stale-pin)).

## Silent retries

**Symptom.** The caller says something the Navigator does not match, hears
nothing, repeats, hears nothing, and is eventually disconnected after a generic
error line.

**Cause.** Two independent gaps, usually together:

- **Empty apology lists.** `noMatchApologies` and `noInputsApologies` with no
  entries means the retry says nothing at all. The caller gets dead air and
  assumes the call dropped.
- **Unwired branches.** The category catch-all, `Failure` and `Timeout` often
  have no target even when `Max No Matches` and `Max No Inputs` are correctly
  wired to an error Communicate. Check each branch individually; partial wiring
  reads as complete at a glance.

**Fix.** The `apologies` op adds reprompts, and the `wire` op points every
branch at a deliberate destination (`"error"`, `"exit"` or an action). When the
flow never saved its user input settings, the `apologies` op refuses: open
Settings > User Input in Architect once, save and publish, then use the op. The
`kbFallback` op can turn Max No Matches into a knowledge lookup instead of the
error line.

This one is frequently left as a known gap on a demo. That is a legitimate
choice; make it a decision the user makes, not one they discover on a call.

## Promised a person

**Symptom.** An intent answers "Let me connect you with someone" and the call
ends.

**Cause.** A speak-only intent (no destination, or the global fallback template)
says it will connect the caller, then the bot flow exits. Unless the inbound
call flow transfers, that exit is a disconnect.

**Fix.** Route the intent to a wrapper with Transfer to ACD (the `route` op), or
reword it to give a number or website. Then settle escalation for the whole
Navigator ([design-build.md](design-build.md#step-3a-decide-escalation)).

## Escalation ends the call

**Symptom.** The AVA says it will transfer the caller, and the call drops.

**Cause.** An AVA called directly by the Navigator escalates by ending; the
Navigator then exits to the inbound call flow, which by default disconnects. A
wrapper without Transfer to ACD does the same.

**Fix.** Wrappers with a transfer and the `route` op to point the intents at
them, or a transfer in the inbound call flow. Record the decision as
`escalation.decision`.

## Nested Navigator

**Symptom.** After routing, the caller is asked what they need again, sometimes
by a different brand's greeting.

**Cause.** An intent routes to a bot flow that is itself a Navigator. It
classifies the caller a second time. It also can't be exported, so wrapper
tooling reports it rather than patching it.

**Fix.** Route those intents to this Navigator's own assistants or wrappers.

## Stale pin

**Symptom.** An AVA was tuned and published, but callers still hear the old
behaviour.

**Cause.** A direct AVA route pins the version it was built with. Wrappers don't
pin.

**Fix.** `navigator-flow.js pins --flow <navigator> --write-ops repin-ops.json`,
then patch and publish ([routed-avas.md](routed-avas.md#repinning-direct-ava-routes)).

## Reporting

Report the symptom, the cause, the fix, and **which layer owns it**: a
Navigator configuration op, a wrapper patch, an AVA publish, or Architect work
that remains manual. Add every manual item to `manualSteps` in `compass.json`
([run-state.md](run-state.md)).

Never describe a manual step as done. After any fix, publish through the gate,
audit again, and report what the audit found rather than what you expected.
