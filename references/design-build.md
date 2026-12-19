# Design and Build

Modes `design` and `build`. Assemble the `NavigatorDraft`, preview it, get
approval, and build the two flows.

**`ava-navigator` remains the source of truth** for the draft schema, the live
checks, the preview loop, failure handling and the CCA-to-AVA binding rules.
Read its reference files rather than working from memory:

- `ava-navigator/references/draft-lifecycle.md` — draft shape, the full table
  of live checks, preview failures, the build sequence, reporting.
- `ava-navigator/references/cca-configuration.md` — schema choice, binding
  rules, `postCreateAction`.
- `ava-navigator/references/cca-ava-binding.md` — what a binding must satisfy.

This file covers only what Navigator Compass adds on top.

## Where the draft lives

```
<workspace>/.ava-lifecycle/<navigator-slug>/<version>.json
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
   already bound with `scripts/bind-start-context.js`, use `skip`: there is
   nothing left for the server to bind.
4. **Confirm the file.** Edit only `_meta.status` from `draft` to `confirmed`.
   Change nothing else, and never do this before this step.
5. `build_navigator(path)` with the same absolute path.

## After a successful build

Report `botFlowId`, `inboundCallFlowId`, `categoryId`, `intentIds`, the schema
id if CCA was used, every warning, and each binding's outcome. The inbound call
flow is **absent** when the org had no usable voice; a warning says so.

Write `flowIds` into `compass.json`, then run the readiness checks in
[routed-avas.md](routed-avas.md#readiness-checks) on every routed AVA: the
start-context smoke turn, the missing-start-context turn, the crisis turn and
knowledge routing. Fix what fails before offering the Navigator for testing.

Then say plainly what remains manual:

- Attach a phone number (Admin > Telephony > DID Numbers / Call Routing).
- Build any slot disambiguation from the Architect build sheet.
- Place a test call. Nothing in this workflow exercises the live classifier.

Then offer [interrogate.md](interrogate.md).

## When a build fails

- **Nothing created:** the file is still `confirmed`. Say what to fix. After
  fixing, call `preview_navigator` again — which resets it to `draft` — and
  redo the approval.
- **Failed partway:** the error carries `detail.created` with ids. Report
  **every created id** and say plainly that nothing is rolled back and there is
  no resume. Do not retry automatically; a retry reuses the taxonomy but
  creates fresh flow shells, leaving the earlier flows as duplicates. Let the
  user choose between cleaning up and retrying with that known cost.

## Rebuilding later

A published draft file is a historical record and is never overwritten. Changes
start a new version file: copy the published draft, edit, preview.

Be honest that `build_navigator` creates a **new pair of flows** every time. It
does not update the previous ones, and the old flows keep running until the
phone number is pointed at the new inbound call flow.
