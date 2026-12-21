# Design and Build

Modes `design` and `build`. Assemble the `NavigatorDraft`, preview it, get
approval, and build the two flows.

**`ava-navigator` remains the source of truth** for the draft schema, the live
checks, the preview loop, failure handling and the CCA-to-AVA binding rules.
Read these **ava-navigator** reference files rather than working from memory:

- `draft-lifecycle.md` — draft shape, the full table of live checks, preview
  failures, the build sequence, reporting.
- `cca-configuration.md` — schema choice, binding rules, `postCreateAction`.
- `cca-ava-binding.md` — what a binding must satisfy.

This file covers only what Navigator Compass adds on top.

## Where the draft lives

```
LIFECYCLE_DIR/<navigator-slug>/<version>.json
```

`<version>` is the last **published** version plus one, starting at 1. List the
slug directory, read each `<n>.json`'s `_meta.status`, take the highest `n`
that is `published`, add one. Reuse an existing `draft` or `confirmed` file you
are still iterating on rather than creating a new number.

`draftFilePath` is required and you must supply it as an absolute path.

## Set the spoken lines deliberately

The draft carries the only system-generated speech: `greetingLine`,
`errorLine` and `intentFallbackTemplate`. All three default to English.

### The greeting collision

**`greetingLine` must not ask a question.**

The Agentic Ask for Intent writes its own opening question at runtime — nothing
in the flow document supplies it, and nothing in the draft controls it. In
practice it comes out as "How can I help you today?". If `greetingLine` also
asks, the caller hears two near-identical questions back to back before saying
anything, and the second one makes the first look broken.

The default `greetingLine` is `"Hi, how can I help you today?"`, which collides
exactly. Change it or clear it.

Good: `"Thanks for calling Acme."` — a statement; the agentic action asks.
Bad: `"Welcome to Acme. What can I do for you?"` — collides.

Remember the inbound call flow usually has its own greeting too, so the caller
may already have heard a welcome before the bot flow speaks at all. Two
greetings plus an agentic question is three openings. Keep the bot flow's line
short or empty.

### Non-English Navigators

When `language` is anything other than `en-US`, **translate all three lines
yourself** before previewing. Never ask the user to type translated strings.
Keep both `{intent}` and `{category}` placeholders in
`intentFallbackTemplate`.

Preview warns when a line is left at its English default for a non-English
language. It also warns when the org has no live text-to-speech voice for the
language, in which case **the inbound call flow is not created at all** — only
the bot flow. Surface that before building, not after.

## Step 3a: decide escalation

Before the preview, settle how a caller who needs a person reaches one. Ask,
recommended first, and record the answer as `escalation.decision` in
`compass.json`:

1. **Wrappers** (`wrappers`). One wrapper bot flow per routed AVA, each
   transferring to a named queue with wrap-up codes and an After Contact summary
   ([routed-avas.md](routed-avas.md#wrapper-bot-flows)). Recommend it whenever an
   AVA can escalate; wrappers also remove version pinning.
2. **Transfer in the inbound call flow** (`inbound-transfer`). The Navigator
   exits and the inbound call flow transfers. Simpler, but every exit reaches
   the queue, including a speak-only intent that already answered.
3. **The destinations already escalate** (`existing-destinations`). The routed
   Guides or bot flows transfer on their own. `audit-navigator.js --deep`
   confirms it after the build.
4. **Accept a disconnect** (`accept-disconnect`). No person is reachable. Say
   plainly that an AVA escalation then ends the call.

Whichever is chosen, an intent like "speak to a person" must reach something
that transfers. A speak-only line that says "connecting you" and then exits is
a defect; the audit fails it (`speak-promises-person`). Reuse or create the
queue with `ensure-queue.js`, and say so when it has no members: every
escalation would wait in an empty queue.

### Max No Matches and the knowledge fallback

Ask now whether a caller who matches nothing should get a knowledge lookup: the
Navigator searches a Workbench V2 knowledge base with the caller's last words,
reads back a confident answer, or plays a no-answer line, then closes. It needs
a knowledge base chosen through [knowledge.md](knowledge.md) and the data
action from `kb-fallback.js`, and it is added after the build with the
`kbFallback` op ([Change a published Navigator](#change-a-published-navigator)).
Deciding now leaves time to build the knowledge.

## Step 3b: decide caller safety

Emergency and crisis numbers (in the US, 911 and the 988 Suicide and Crisis
Lifeline) belong only where a caller's health or safety can be in question:
healthcare, pharmacy and behavioural health; utilities such as gas, electric
and water; and any other business whose callers may report a danger to someone's
health or safety. Everywhere else, a retailer, a bank or a software help desk
for example, they stay out of every spoken line, Guardrails message,
instruction and test.

Propose the answer from the business and its intents, confirm it with the user
when it is not obvious, and record it as `safety` in `compass.json`:

- **Relevant** (`relevant: true`, with `why`): `emergencyNumbers` and
  `crisisNumbers`, US defaults `["911"]` and `["988"]`; set others for callers
  outside the US. The user can drop either list, for example a utility that
  wants the emergency number but not the crisis line. An emergency intent that
  tells callers to hang up and call the emergency number, and a CRISIS
  instruction in the assistants, are part of the design only here.
- **Not relevant** (`relevant: false`, with `why`): no numbers anywhere.

Either way every routed AVA's Guardrails event message has to work for a caller
in distress: the platform's built-in Harmful guardrail fires on hopelessness
statements in any business, and the caller hears only that message. Where
safety is relevant it gives the crisis line; where it is not, it offers a
person ([routed-avas.md](routed-avas.md#readiness-checks)). `audit-navigator.js`
follows the decision: it fails a missing crisis line where safety is relevant
and warns on 911 or 988 where it is not.

## Preview

```
preview_navigator(draft, draftFilePath)
```

Echo the returned `draftPath`, `htmlPath` and `warnings`. **Do not read the
HTML back into context**; the user opens it.

The preview is not approval. Invite edits. Route each one:

| Change | What you do |
| --- | --- |
| Add or remove an asset | Research only that asset; update the owning intent; prune any `ccaBinding` entry referencing a removed AVA; redo the coverage check; preview again |
| Anything else | Patch the in-memory draft; preview again; no sub-agent |

A 400 lists **every** violation at once. Fix the draft and call again rather
than working around it. The most common causes, in order: a description under
80 characters, a duplicate intent name, an unpublished asset, and a
`DIGITALBOT` flow where a `BOT` flow was needed.

## Build

1. **Explicit approval** of the preview. Never infer it.
2. **Read back the manual work.** Before anything is created, list the open
   `manualSteps` from `compass.json` plus phone number attachment, and anything
   from [slots.md](slots.md). The user should hear what is still theirs to do
   *before* the flows exist.
3. **Production gate.** If `postCreateAction` is
   `bind_and_publish_production`, stop and warn that building publishes a new
   version of the AVA to production, locking the version contract and routing
   live traffic to it. Require a separate explicit yes. The server never asks
   again. When the Navigator routes to wrapper bot flows, or Start Context was
   already bound with `bind-start-context.js`, use `skip`: there is
   nothing left for the server to bind.
4. **Confirm the file.** Edit only `_meta.status` from `draft` to `confirmed`.
   Change nothing else, and never do this before this step.
5. `build_navigator(path)` with the same absolute path.

## After a successful build

Report `botFlowId`, `inboundCallFlowId`, `categoryId`, `intentIds`, the schema
id if CCA was used, every warning, and each binding's outcome. The inbound call
flow is **absent** when the org had no usable voice; a warning says so.

Save the result as `builds/<n>.result.json`, write `flowIds` into
`compass.json`, and record what was created:

```
node compass-status.js --navigator <dir> --from-build builds/<n>.result.json [--schema-created]
```

Then audit the new flows:

```
node audit-navigator.js --flow <botFlowId> --deep --navigator <dir>
```

A fresh build typically leaves the catch-all, Failure and Timeout paths
unwired, no reprompts saved, and caller words not passed on. The audit names
each one and writes `audit/<slug>.v<n>.fix-ops.json`; show the findings, and
apply the ones the user accepts through
[Change a published Navigator](#change-a-published-navigator). With wrappers,
run `wire-caller-request.js --from-navigator <botFlowId> --verify` too.

Then run the readiness checks in
[routed-avas.md](routed-avas.md#readiness-checks) on every routed AVA: the
start-context smoke turn, the missing-start-context turn, the guardrail turn and
knowledge routing. Fix what fails before offering the Navigator for testing.

Then say plainly what remains manual:

- Attach a phone number (Admin > Telephony > DID Numbers / Call Routing).
- Build any slot disambiguation from the Architect build sheet.
- Place a test call. Nothing in this workflow exercises the live classifier.

Then offer [tune.md](tune.md), and [monitor.md](monitor.md) once calls come in.
When the draft was not interrogated before the build, offer
[interrogate.md](interrogate.md) first.

## When a build fails

- **Nothing created:** the file is still `confirmed`. Say what to fix. After
  fixing, call `preview_navigator` again — which resets it to `draft` — and
  redo the approval.
- **Failed partway:** the error carries `detail.created` with ids. Report
  **every created id** and say plainly that nothing is rolled back and there is
  no resume. Do not retry automatically; a retry reuses the taxonomy but
  creates fresh flow shells, leaving the earlier flows as duplicates. Let the
  user choose between cleaning up and retrying with that known cost.

## Change a published Navigator

Use this for audit fixes, repins after tuning, greeting and reprompt edits,
pointing intents at wrappers, and the knowledge fallback. Adding, removing or
renaming an intent is a rebuild (below).

```
node navigator-flow.js read --flow "<navigator>" --out flows
node navigator-flow.js show --config flows/<slug>.v<n>.config.json
node navigator-flow.js patch --config flows/<slug>.v<n>.config.json --ops <ops>.json
node navigator-flow.js publish --flow "<navigator>" --config flows/<slug>.patched.config.json --navigator <dir>
node navigator-flow.js publish ... --apply
```

`read` saves the published configuration and notes the version it came from;
when someone has saved an unpublished edit in Architect it saves that too, and
you ask whose it is before going further. `patch` applies a list of ops and
checks the result for dangling or unreachable actions:

| Op | Does |
| --- | --- |
| `greeting` | Sets or removes the opening line; refuses a question unless `allowQuestion` |
| `apologies` | Sets the no-input and no-match reprompts; refuses when the flow never saved reprompt settings |
| `wire` | Points the catch-all, Failure, Timeout, Max No Inputs, Max No Matches or named intents at the error line, Exit or an action |
| `callerWords` | Passes the caller's last words to each called bot flow and each direct AVA's `caller_request` |
| `repin` | Moves direct AVA routes to new versions |
| `route` | Points intents at a bot flow (usually a wrapper), replacing a direct AVA call or a speak-only line |
| `kbSwap` | Points the knowledge lookup at another knowledge base |
| `kbFallback` | Adds the knowledge lookup on Max No Matches, from `kb-fallback.js`'s contract |

`publish` without `--apply` prints the diff. Show it and get an explicit yes;
autopilot never publishes a Navigator change the user has not approved in
scope. With `--apply` it refuses when the flow has moved on since `read`
(read again rather than forcing it), saves the current configuration as the
rollback file, publishes, reads the result back, and records the build in
`compass.json`. Undo is `navigator-flow.js rollback --flow … --config <rollback
file> --apply`, which is itself a new published version. Audit again after
every publish.

## Rebuilding later

A published draft file is a historical record and is never overwritten. Changes
to the intent set start a new version file: copy the published draft, edit,
preview.

Be honest that `build_navigator` creates a **new pair of flows** every time. It
does not update the previous ones, and the old flows keep running until the
phone number is pointed at the new inbound call flow. Everything in
[Change a published Navigator](#change-a-published-navigator) has to be
reapplied to the new flows, and the old ones are teardown candidates
([teardown.md](teardown.md)).
