# Diagnose

Mode `diagnose`. For a Navigator that is already built and behaving badly on
live calls. Symptom first, then cause, then the fix.

| Symptom | Cause | Section |
| --- | --- | --- |
| Caller hears the same question twice before speaking | Static greeting collides with the agentic question | [Double greeting](#double-greeting) |
| The AVA re-asks what the caller already said | No utterance passed through the three-link chain | [Lost utterance](#lost-utterance) |
| Silence, then a disconnect on an error line | Unwired branches and empty apology lists | [Silent retries](#silent-retries) |
| An intent reaches the wrong destination | Intent design | [interrogate.md](interrogate.md) |

## Inspecting a live Navigator

Navigator bot flows **do not export to YAML**. An Architect export job for a
flow with `navigatorVirtualAgentEnabled: true` returns a bare `Failure` with no
message, even when the job is polled directly. There is no "checkout" REST
endpoint either; normal Architect editing is an export job, modify, import job
round trip, and the export half is unavailable here.

So: read the Navigator, edit it by hand in Architect, read it back to verify.

```
GET /api/v2/flows/{flowId}                                  -> publishedVersion.id
GET /api/v2/flows/{flowId}/latestconfiguration              -> the saved draft
GET /api/v2/flows/{flowId}/versions/{version}/configuration -> what is actually running
```

Compare those last two deliberately. A saved-but-unpublished edit explains a
great many "I already fixed that" reports.

One parsing trap when reading a configuration: an unset field is not absent.
It appears with `config.emp` set. Treat `emp` as empty, or every unset field
reads as a populated object.

The **wrapper** bot flows a Navigator routes through are ordinary `BOT` flows
and *do* export and import normally. Anything that can be pushed down into a
wrapper is automatable; anything that must live in the Navigator itself is
hand work.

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

**Fix.** In Architect, either delete the greeting Communicate action or change
it to a statement that does not ask a question ("Thanks for calling Acme.").
Then republish.

Check the inbound call flow too. It commonly has its own welcome, so a caller
can hear three openings before being asked anything.

## Lost utterance

**Symptom.** The caller explains what they need, gets routed correctly, and the
AVA opens by asking what they need. Routing is right; context is gone.

**Cause.** Intent capture and start context are separate mechanisms. Routing on
intent does not carry the words. Three links must all be present, and each
breaks differently:

| Link | Where | Breaks as |
| --- | --- | --- |
| 1 | Navigator passes the utterance to the wrapper flow | Nothing to pass on |
| 2 | Wrapper passes it into the AVA call | Variable exists, binding empty |
| 3 | AVA declares somewhere to receive it | Value arrives, AVA ignores it |

Note that `Call Bot Flow`'s **Input Text** is not this. Input Text seeds the
called flow with an utterance to classify; it does not populate an AVA's start
context. They are easy to confuse and fixing the wrong one changes nothing.

### Link 1 — Navigator to wrapper

Manual, in Architect, on **every** intent branch. On each Call Bot Flow action,
add an input variable named exactly for the wrapper's input variable and set it
to `Session.LastCollectionUtterance`, the built-in holding what the caller last
said.

Verify by reading the **published** version's configuration and counting Call
Bot Flow actions that carry the input. All of them, or the ones missed will
look like intermittent failures.

### Link 2 — wrapper to AVA

Automatable, via export, patch, import.

Declare an input variable on the wrapper flow, then bind it on the AVA call.
The binding is the trap: **AVA inputs reject a direct variable binding** and
import fails with

```
Parameter 'variableToAssign' in 'ArchValueString.setVariable' is invalid ... CanBeVariable:false
```

They accept an **expression**. In the exported YAML, bind through `exp:`, not
`var:`:

```yaml
caller_request:
  exp: Flow.CallerRequest
```

Re-import to the **original flow id**. An import job both saves and publishes.

### Link 3 — the AVA

Automatable, via the Sage API at `/api/v2/agentic/virtualagents`.

An AVA receives start context through the reserved `InputData` object type on
its `types` array. `OutputData` is the matching end context. If an AVA has no
`InputData` at all, it cannot receive anything, and that is common — an AVA
built before the Navigator usually has none.

Add the field type, add the field to `InputData`, then add an instruction
telling the AVA what to do when it arrives. Without the instruction the value
is present and unused, which looks identical to the value never arriving.

The instruction should say: do not greet, do not ask what they need, do not
make them repeat themselves; act on it straight away and ask only for what is
still missing. Say explicitly what to do when it is something the AVA cannot
help with.

**Keep every AI-disclosure instruction intact.** Suppressing the greeting must
not suppress the disclosure. Re-read them after editing.

Publish each AVA as `ProductionReady` and expect **HTTP 429** on a bulk run.
Make the updater idempotent, pause, and re-run rather than writing a partial
pass.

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

**Fix.** Both are manual Architect work: add apology text so a retry is audible,
and wire every branch to a deliberate destination.

This one is frequently left as a known gap on a demo. That is a legitimate
choice — just make it a decision the user makes, not one they discover on a
call.

## Reporting

Report the symptom, the cause, the fix, and **which layer owns it**, because
that decides whether it can be automated. Add every manual item to
`manualSteps` in `compass.json` ([run-state.md](run-state.md)).

Never describe a manual Architect step as done. Say what the user must do,
then verify by reading the published configuration back and reporting what you
actually found.
