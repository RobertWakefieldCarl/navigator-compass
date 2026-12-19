---
name: navigator-compass
description: >-
  End-to-end workflow for a Genesys Cloud Navigator front door: investigate the
  org's existing call flows, bot flows, Guides and AVAs; source intents from
  assets, an existing bot flow, a requirements document or the company website;
  design CCA-backed slots and post-intent disambiguation; bind the routed AVAs;
  build the Navigator; interrogate its intent design; tune the routed AVAs;
  diagnose a built Navigator; produce an end-to-end demo; and write a clean
  HTML overview of everything the Navigator and its assistants do. Use when the user
  mentions Navigator Compass, wants to stand up or revise a Navigator / front
  door / intent router, asks which flows and assets a Navigator should route
  to, or wants an existing Navigator audited.
disable-model-invocation: true
metadata:
  version: 1.2.0
---

# Navigator Compass

One entry point for the whole Navigator lifecycle. It orchestrates work that
already lives in other skills rather than reimplementing it, and owns the parts
that did not exist before: discovery, intent sourcing, slot design, and
diagnosis of a Navigator that is already live.

**A Navigator is one bot flow** (an Agentic Ask for Intent plus per-intent
routing) **and one inbound call flow that calls it.** Each intent either routes
to a linked asset (AVA, Guide or bot flow) or speaks itself and exits.

## Pick a mode first

Always open by asking which mode to run, with `AskQuestion`. Never assume.
Offer exactly these, in this order, with the one-line summaries below:

| Mode | What it does | Reference |
| --- | --- | --- |
| `discover` | Inventory the org's call flows, bot flows, Guides, AVAs and queues; map today's routing; shortlist routing destinations | [discover.md](references/discover.md) |
| `intents` | Source the intent list from assets, an existing bot flow, a document, or the company website | [intent-sources.md](references/intent-sources.md) |
| `slots` | Design CCA-backed slots and post-intent disambiguation; emit the Architect build sheet | [slots.md](references/slots.md) |
| `design` | Assemble the draft and preview it | [design-build.md](references/design-build.md) |
| `build` | Confirm the draft and build the two flows | [design-build.md](references/design-build.md) |
| `interrogate` | Stress-test the intent design and report accuracy | [interrogate.md](references/interrogate.md) |
| `tune` | Run empathy, comfort and voice tuning across every routed AVA, then the readiness checks | [tune.md](references/tune.md) |
| `diagnose` | Audit a Navigator that is already built and live | [diagnose.md](references/diagnose.md) |
| `demo` | Produce the end-to-end demo: page, call video, digital replay video, transcript, bundle | [demo.md](references/demo.md) |
| `overview` | Write one clean, self-contained HTML document of everything the Navigator and its assistants do | [overview.md](references/overview.md) |
| `full` | `discover` → `intents` → `slots` → `design` → `build` → `interrogate` → `tune` → `demo` → `overview` | all of the above |

What every routed AVA needs (Start Context binding, wrappers, readiness checks)
is in [routed-avas.md](references/routed-avas.md); `slots`, `build` and `tune`
all use it.

Modes compose through one shared state file, so a user can stop after any mode
and resume later. Read [run-state.md](references/run-state.md) before the first
mode writes anything.

If the user named a mode in their opening message, confirm it rather than
re-asking, and say which modes you are skipping.

## Non-negotiables

These hold in every mode.

- **Never silently default a decision the user owns:** the asset list, the
  intent list, the Navigator name, the `language`, whether CCA is used, which
  CCA schema, and `postCreateAction`. Collect or confirm each one explicitly.
- **Stop on an unresolved asset.** Not found, ambiguous, or unpublished all
  mean stop and ask. Never guess between candidates and never drop an asset.
- **Never claim something was created that was not.** Everything before
  `build_navigator` is a proposal. Say so.
- **Never claim a manual step was automated.** Several things in this
  workflow genuinely cannot be automated; they are listed under "What this
  cannot do". Hand them over as instructions, honestly labelled.
- **Create a CCA schema only on explicit authorization.** A Conversation
  Custom Attributes schema cannot be deleted once created, not even by an
  admin. Prefer an existing one. Create only after the user has seen the title
  and every field, has heard the PII warning, and has said yes to creation
  specifically; never create a second schema with the same title, and never
  edit one. See [slots.md](references/slots.md).
- **Bind before the first production publish.** An AVA's Start Context locks
  once it has a ProductionReady version.
- **Every routed AVA's Guardrails message must be crisis-safe.** The
  platform's built-in Harmful guardrail intercepts hopelessness statements and
  the caller hears only that message. See
  [routed-avas.md](references/routed-avas.md#readiness-checks).
- **Treat flow outcomes as permanent.** The Platform API has no delete for
  them. Confirm before creating any.
- **Never change a published Navigator in place.** Changes start a new
  version file; `build_navigator` always builds a *new* pair of flows.

## What this cannot do

State these plainly whenever they become relevant. Do not design around them
silently, and do not promise them.

1. **The draft has no slot concept.** `preview_navigator`'s `NavigatorDraft`
   carries `name`, `description`, `examplePhrases`, `id` and `asset` per intent
   and nothing else. Post-intent slot disambiguation cannot be emitted by
   `build_navigator`; it is a manual Architect step. See
   [slots.md](references/slots.md).
2. **Navigator bot flows do not export to YAML.** The Architect export job
   returns `Failure` with no message for a flow with
   `navigatorVirtualAgentEnabled: true`. There is no supported
   export-edit-reimport round trip, so every post-build change to the Navigator
   flow is manual. Wrapper bot flows *do* export normally.
3. **No tool reaches the live intent classifier.** `interrogate` simulates it
   with isolated sub-agents. Say so in every handoff and recommend live test
   calls once a number is attached.
4. **Phone number attachment is always manual** (Admin > Telephony > DID
   Numbers / Call Routing). This workflow never attaches one.
5. **A Navigator-routed bot flow cannot read the caller's number.** Architect
   rejects `Call.Ani` in a bot flow, and the inbound flow passes no inputs, so
   any AVA that expected the number in start context gets nothing. It must ask.

## Sibling skills this delegates to

Read these when a mode calls for them. They remain the source of truth; do not
duplicate their content here, and do not edit them.

| Skill | Used by | For |
| --- | --- | --- |
| `ava-navigator` | `design`, `build` | The draft schema, live checks, preview loop, build and reporting |
| `ava-navigator-interrogator` | `interrogate` | Test-set generation, blind classification, scoring, the report |
| `ava-poc-demo` | `demo` | The end-to-end demo build |
| `gc-routing-optimization` | `discover` | Org-wide inventory and the routing map |
| `gc-callflow-test` | `discover` | Fetching, linting and simulating a specific call flow |
| `ava-bot-flow-builder` | `slots`, `build` | Wrapper bot flows, outcomes and milestones, when the user asks for them |
| `ava-wrap-up-codes`, `gc-wrapup-codes` | `build` | The shared wrap-up catalogue for wrappers (queue creation is this skill's own gated step) |
| `ava-knowledge`, `axl-kb-v2-import` | `intents`, `build` | A knowledge assistant for intents with no destination |
| `aux-ava-empathy-battery` | `tune` | Empathy probes and scorecards per routed AVA |
| `ava-comfort-tuning` | `tune` | Per-tool comfort statements |
| `ava-voice-humanizer` | `tune` | The words-and-markup pass for the TTS engine callers hear |
| `ava-knowledge-gaps` | `tune` | Questions the routed AVAs could not answer |
| `ava-critique` | `tune`, `demo` | Wording problems found along the way |

The `ava-navigator-researcher` sub-agent resolves and verifies assets. Dispatch
it **once, batched**, never one asset per dispatch. It never talks to the user
and never proposes anything; you are the only thing that talks to the user.

## Workspace layout

Everything lives under the existing lifecycle tree so `preview_navigator` and
`build_navigator` keep working unchanged:

```
<workspace>/.ava-lifecycle/<navigator-slug>/
├── compass.json          # Navigator Compass run state (run-state.md)
├── <n>.json              # the NavigatorDraft, version n
├── <n>.html              # preview rendered by preview_navigator
├── discovery/            # discover mode output
├── slots/                # slot design and the Architect build sheet
├── cca/                  # schema spec, schema.created.json, bind-plan.json, bind-result.json
├── org/                  # queue and wrap-up code records
├── wrappers/<key>/       # one wrapper bot flow and summary setting per routed AVA
├── tuning/               # inventory, comfort and voice plans and results
├── interrogator/         # interrogator run folder
└── overview/             # content.json, the narrative behind the overview document
```

## Scripts

Run with Node 22+. They authenticate through the `user-ava-harness` entry in
the Cursor MCP config (`scripts/lib/`), never print credentials, and are dry
runs unless told otherwise.

| Script | Does |
| --- | --- |
| `scripts/build-cca-schema.js --spec <file> [--create]` | Validates a schema spec against the API's rules, writes the schema JSON, flags PII and classifier-fill risk; `--create` creates it unless one with that title exists |
| `scripts/bind-start-context.js --plan <file> [--apply]` | Binds schema fields to each AVA's Start Context, adds the START CONTEXT and confirm-before-use instructions, publishes ProductionReady, resumes after a failure |
| `scripts/build-overview.js --navigator <dir> [--scaffold] [--content <file>] [--out <file>]` | Offline. `--scaffold` pre-fills `overview/content.json` from the run's files; the build reads intents, routes, versions, fields, codes, ids and test counts from those files, refuses while any TODO remains, and writes one self-contained HTML file |

`<navigator-slug>` is the Navigator `name`, lowercased, runs of non-alphanumeric
characters replaced by one hyphen, trimmed. Same rule `ava-design` uses.

## Running `full`

Run the modes in order, and **stop at each handoff for explicit approval**
before moving on. A long chain is not a licence to skip confirmations; it is
where skipping them is most expensive.

**Autopilot** is the one exception, and only when the user asks for it ("proceed
without interruption using recommended suggestions"). Then take the recommended
option at each gate, log every such choice in `compass.json` `decisions`
([run-state.md](references/run-state.md)), and report them all at the end. It
still refuses anything irreversible the user has not approved in scope:
creating a CCA schema, creating flow outcomes, publishing an AVA to production
outside the approved set, and changing a published Navigator.

Carry forward between modes:

- `discover` → `intents`: the shortlisted destinations become asset hints.
- `intents` → `slots`: each intent's description decides whether it needs a slot.
- `slots` → `design`: the chosen CCA schema becomes the draft's `cca` entry, and
  each AVA's `proposedBindings` is bound before any production publish.
- `design` → `build`: the approved draft path.
- `build` → `interrogate`: the published category and the flow ids.
- `interrogate` → `tune`: the routed AVAs and their current versions.
- `tune` → `demo`: the final versions, the TTS engine, and any wording findings.
- `demo` → `overview`: the journeys and both video paths, which the overview's testing section names.

Before `build`, re-read ["What this cannot do"](#what-this-cannot-do) to the
user as a short list of what they will still have to do by hand. They should
hear it before the flows exist, not after.

## Reporting

End every mode with:

1. **What changed**, naming each created or modified resource with its id.
2. **What is still a proposal**, if anything.
3. **What the user must do manually**, from "What this cannot do".
4. **The next mode**, offered rather than assumed.

Give file paths for artifacts and let the user open them. Do not read generated
HTML back into context.
