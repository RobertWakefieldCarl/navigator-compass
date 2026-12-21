---
name: navigator-compass
description: >-
  Runs the whole lifecycle of a Genesys Cloud Navigator, the intent-routed
  front door made of one Agentic Ask for Intent bot flow and the inbound call
  flow that calls it. Inventories the org's call flows, bot flows, Guides, AVAs
  and queues; sources intents from assets, an existing bot flow, a requirements
  document or the company website; designs CCA slots; binds Start Context on
  every routed AVA; reuses or builds knowledge; previews and builds the
  Navigator; stress-tests its intents with blind sub-agent classification;
  edits, audits and monitors a live Navigator; tunes the routed AVAs; produces
  an end-to-end demo and an HTML overview; and tears a run down. Every mode
  resumes from one run-state file. Requires the user-ava-harness MCP and
  published routing destinations. Use when
  the user mentions Navigator Compass, wants to stand up, revise, audit,
  monitor or remove a Navigator, front door or intent router, or asks which
  flows and assets a Navigator should route to.
metadata:
  version: "1.4.1"
compatibility: >-
  user-ava-harness MCP with Genesys Cloud client credentials and AVA_HABITAT.
  Node.js 22+ for the bundled scripts. Python 3.9+ for interrogate. Playwright,
  ffmpeg and a speech-engine key for demo. Sibling skills ava-navigator,
  ava-navigator-interrogator, ava-poc-demo and gc-routing-optimization. Reads
  and writes LIFECYCLE_DIR/<navigator-slug>/ in the lifecycle workspace.
---

# Navigator Compass

> One entry point for the whole Navigator lifecycle, from "what does this org
> route today?" to a built, tested, tuned and demoed front door, resumable
> after any step.

## What a Navigator is

**One bot flow and one inbound call flow.** The inbound call flow answers the
call and hands it to the Navigator bot flow, whose Agentic Ask for Intent
classifies what the caller wants. Each intent then either routes to a linked
asset or speaks itself and exits:

```
Caller ─▶ Inbound call flow ─▶ Navigator bot flow (Agentic Ask for Intent)
                                        │
            ┌──────────────┬────────────┴─┬──────────────────────┐
            ▼              ▼              ▼                      ▼
           AVA           Guide      Bot flow (BOT)      Unlinked intent
                                                        (speaks and exits)
```

## What this skill owns

It **orchestrates** work that already lives in sibling skills (drafting and
building, interrogation, tuning, demos) rather than reimplementing it, and
**owns** the parts that had no home before:

- **Discovery** of what the org routes today and what the Navigator should route to.
- **Intent sourcing** from assets, an existing bot flow, a document or a website.
- **Slot design** with Conversation Custom Attributes (CCA) and the Start Context binding behind it.
- **Knowledge choice**: the org's existing knowledge first, then reuse, extend or create ([knowledge.md](knowledge.md)).
- **Escalation**: wrappers, a queue and wrap-up codes, so a caller who needs a person reaches one.
- **Changes to a published Navigator** through its configuration, with a diff, a gate and a rollback file.
- **Audit, diagnosis and monitoring** of a Navigator that is already live.
- **Teardown** of what a run created, from a ledger.
- **Run state** in one `compass.json`, so a user can stop after any mode and resume later.

## Prerequisites

Check these before the first mode runs, and name anything missing rather than
discovering it halfway through a build.

**Every mode**

- **AVA harness MCP pointed at the right org.** A `user-ava-harness` (or
  `ava-harness`) entry in the Cursor MCP config (`mcp.json` in the user's
  `.cursor` folder) with real values for `GENESYS_CLIENT_ID`,
  `GENESYS_CLIENT_SECRET` and `AVA_HABITAT`; the scripts refuse placeholders.
  Confirm the org with the user before anything is written.
- **An OAuth client whose role covers the run:** read access to flows, AVAs,
  Guides and queues for `discover` and `diagnose`; create and publish rights on
  Architect flows and AVA versions for `build` and `tune`; and, only where the
  user approves them, CCA schemas, queues and wrap-up codes. The
  `gc-routing-optimization` preflight names any missing read permission.
- **Node.js 22+** for the bundled scripts (see [Scripts](#scripts)).
- **The sibling skills** listed under
  [Sibling skills this delegates to](#sibling-skills-this-delegates-to). They
  are the source of truth for their parts; this skill reads them at run time.

**Per mode**

| Mode | Also needs |
| --- | --- |
| `discover` | `gc-routing-optimization`; `gc-callflow-test` for a single-flow deep dive |
| `intents` | At least one source: confirmed destinations, an existing intent bot flow, a requirements document, or the company website |
| `slots` | An existing CCA schema, or the user's explicit approval to create one (it can never be deleted) |
| `design`, `build` | The Navigator `name` and `language`; at least one published destination (an AVA with a ProductionReady version, a published Guide, or a published voice `BOT` flow); a live TTS voice for the language, or no inbound call flow is built |
| `interrogate` | An approved draft or a built Navigator; Python 3.9+ for the interrogator's scoring scripts |
| `tune` | Published routed AVAs and Cicero access through the harness |
| `diagnose` | The live Navigator's bot flow id (or name) and a description of the symptom callers hear |
| `monitor` | A live Navigator that has taken calls; analytics read access |
| `demo` | Everything `ava-poc-demo` needs (Playwright, ffmpeg, a speech-engine key) and routed AVAs with good mock data |
| `overview` | A completed `build`; runs offline from the run's files, no org access |
| `teardown` | A `compass.json` with a created ledger, or inferred items the user confirms; delete rights on what is removed |

## Pick a mode first

Always open by asking which mode to run, with `AskQuestion`. Never assume.
Offer exactly these, in this order, with the one-line summaries below:

| Mode | What it does | Reference |
| --- | --- | --- |
| `discover` | Inventory the org's call flows, bot flows, Guides, AVAs and queues; map today's routing; shortlist routing destinations | [discover.md](discover.md) |
| `intents` | Source the intent list from assets, an existing bot flow, a document, or the company website | [intent-sources.md](intent-sources.md) |
| `slots` | Design CCA-backed slots and post-intent disambiguation; emit the Architect build sheet | [slots.md](slots.md) |
| `design` | Assemble the draft, decide escalation and caller safety, and preview it | [design-build.md](design-build.md) |
| `interrogate` | Stress-test the intent design and report accuracy, on the draft before build or on the live Navigator | [interrogate.md](interrogate.md) |
| `build` | Confirm the draft, build the two flows, audit them; or change a published Navigator in place | [design-build.md](design-build.md) |
| `tune` | Run empathy, comfort and voice tuning across every routed AVA, repin the Navigator, then the readiness checks | [tune.md](tune.md) |
| `diagnose` | Audit a Navigator that is already built and live, and fix what the audit finds | [diagnose.md](diagnose.md) |
| `monitor` | Read what real calls did: outcomes, intents picked, unmatched caller words, wrapper follow-through | [monitor.md](monitor.md) |
| `demo` | Produce the end-to-end demo: page, call video, digital replay video, transcript, bundle, mock data sheet | [demo.md](demo.md) |
| `overview` | Write one clean, self-contained HTML document of everything the Navigator and its assistants do | [overview.md](overview.md) |
| `teardown` | Remove what the run created, with a dry-run plan first | [teardown.md](teardown.md) |
| `full` | `discover` → `intents` → `slots` → `design` → `interrogate` (draft) → `build` → `tune` → `demo` → `overview` | all of the above |

What every routed AVA needs (Start Context binding, wrappers, escalation,
readiness checks) is in [routed-avas.md](routed-avas.md); `slots`, `build` and
`tune` all use it. Knowledge, wherever a mode needs it, follows
[knowledge.md](knowledge.md).

Modes compose through one shared state file, so a user can stop after any mode
and resume later. Read [run-state.md](run-state.md) before the first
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
  edit one. See [slots.md](slots.md).
- **Start Context is append-only once an AVA is ProductionReady.** Properties
  can be added later; they can never be removed, renamed or retyped. Bind
  deliberately, and add with `bind-start-context.js`
  ([routed-avas.md](routed-avas.md)).
- **Emergency and crisis numbers only where caller safety is in question.**
  911, 988 and any crisis instruction or test belong in a Navigator and its
  assistants only for healthcare, utilities, or another business where a
  caller's health or safety can be at stake. Decide it in design-build Step 3b
  and record it as `safety`. Either way, every routed AVA's Guardrails message
  must work for a caller in distress: the built-in Harmful guardrail intercepts
  hopelessness statements in any business and the caller hears only that
  message. See [routed-avas.md](routed-avas.md#readiness-checks).
- **Treat flow outcomes as permanent.** The Platform API has no delete for
  them. Confirm before creating any.
- **Decide escalation before build.** Every Navigator answers "how does a
  caller who needs a person reach one?" (design-build Step 3a). A speak-only
  line that promises a person and then exits is a defect.
- **Check the org's knowledge before creating any**, and let the user choose to
  reuse, extend or create it ([knowledge.md](knowledge.md)).
- **Change a published Navigator only through `navigator-flow.js`**: read,
  patch, show the diff, get an explicit yes, publish, and keep the rollback
  file. `build_navigator` always builds a *new* pair of flows; it never updates
  the live one.
- **Record what you create** in the `created` ledger, so teardown can find it.

## What this cannot do

State these plainly whenever they become relevant. Do not design around them
silently, and do not promise them.

1. **The draft has no slot concept.** `preview_navigator`'s `NavigatorDraft`
   carries `name`, `description`, `examplePhrases`, `id` and `asset` per intent
   and nothing else. Post-intent slot disambiguation cannot be emitted by
   `build_navigator`; it is a manual Architect step. See
   [slots.md](slots.md).
2. **Navigator bot flows do not export to YAML.** The Architect export job
   returns `Failure` with no message for a flow with
   `navigatorVirtualAgentEnabled: true`. Changes go through the flow's
   configuration instead (`navigator-flow.js`): the greeting, reprompts, path
   wiring, caller words, AVA pins, routes and the knowledge fallback. Anything
   beyond those, such as a slot branch after an intent, is still manual in
   Architect. Wrapper bot flows export normally.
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
| `ava-knowledge`, `axl-kb-v2-import` | `intents`, `build` | A Knowledge Fabric source or a Workbench V2 knowledge base, after [knowledge.md](knowledge.md) has checked the org |
| `ava-evaluate` | `monitor`, `tune` | AVA behaviour after routing |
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
`build_navigator` keep working unchanged. `LIFECYCLE_DIR` is the AVA lifecycle
workspace folder that **ava-design** and **ava-navigator** already write to:

```
LIFECYCLE_DIR/<navigator-slug>/
├── compass.json          # Navigator Compass run state (run-state.md)
├── <n>.json              # the NavigatorDraft, version n
├── <n>.html              # preview rendered by preview_navigator
├── discovery/            # discover mode output
├── slots/                # slot design and the Architect build sheet
├── cca/                  # schema spec, schema.created.json, bind-plan.json, bind-result.json
├── org/                  # queue and wrap-up code records
├── knowledge/            # inventory.json, the knowledge search contract
├── wrappers/<key>/       # one wrapper bot flow plan and summary setting per routed AVA
├── wrappers-yaml/        # exported and patched wrapper YAML
├── builds/               # saved build_navigator results
├── flows/                # Navigator configurations: read, patched, rollback, publish results
├── audit/                # audit reports and their fix ops
├── tuning/               # inventory, comfort and voice plans and results
├── interrogator/         # interrogator run folder
├── monitor/<date>/       # report.json, sessions.json, unmatched.json
├── demo/                 # mock-sheet.html and .json
├── overview/             # content.json, the narrative behind the overview document
└── teardown/<date>/      # plan.json, result.json
```

Run the scripts from this folder; the ones without `--navigator` write relative
to where they run.

## Scripts

Run with Node 22+ as `node SKILL_DIR/<script>`, where `SKILL_DIR` is this
skill's folder. They authenticate through the `user-ava-harness` entry in the
Cursor MCP config (`gc.js`, `mcp-credentials.js`, `genesys-client.js`,
`regions.js`), never print credentials, and are dry runs unless told otherwise.

| Script | Does |
| --- | --- |
| `compass-status.js --navigator <dir> [--check \| --normalize [--write] \| --record … \| --from-build <file>]` | Where the run stands; validates `compass.json` against `compass.schema.json`; upgrades older shapes; adds to the created ledger |
| `build-cca-schema.js --spec <file> [--create]` | Validates a schema spec against the API's rules, writes the schema JSON, flags PII and classifier-fill risk; `--create` creates it unless one with that title exists |
| `bind-start-context.js --plan <file> [--apply]` | Binds schema fields to each AVA's Start Context (append-only on a ProductionReady AVA), adds the START CONTEXT and confirm-before-use instructions, publishes ProductionReady, resumes after a failure |
| `knowledge-inventory.js [--match words] [--usage] [--navigator <dir>]` | The org's knowledge bases, Knowledge Fabric sources and settings, ranked against the brand and topics, with what uses each |
| `kb-fallback.js --kb <id\|name> [--queries "a\|b"] [--apply --integration <id>]` | Finds or creates the knowledge search data action behind the Navigator's knowledge fallback, previews answers, writes its contract |
| `ensure-queue.js --name <queue> [--apply]` | Reuses the escalation queue or creates it; records it |
| `wrapper-plans.js --spec wrappers.json` | Writes one `ava-bot-flow-builder` plan per wrapper from a single spec |
| `wire-caller-request.js --from-navigator <id\|name> [--apply] [--verify]` | Passes the caller's words through each wrapper into its AVA's `caller_request` |
| `navigator-flow.js read\|show\|pins\|patch\|publish\|rollback` | Reads a published Navigator's configuration, patches it with ops (greeting, reprompts, wiring, caller words, repin, route, knowledge swap or fallback), and publishes with a diff and a rollback file |
| `audit-navigator.js --flow <id\|name> [--deep] [--navigator <dir>] [--safety relevant\|none]` | Post-build and diagnose checks on a live or saved Navigator, including emergency and crisis numbers against the safety decision; writes the fix ops it can |
| `monitor-navigator.js --navigator <dir> [--days n] [--wrappers]` | Session outcomes, intents picked and unmatched caller words from analytics |
| `mock-sheet.js --navigator <dir>` | The presenter's sheet of mock inputs and what each returns, per routed assistant |
| `teardown.js --navigator <dir> [--include-inferred] [--apply]` | Plans and, with `--apply`, deletes what the run created, in dependency order |
| `build-overview.js --navigator <dir> [--scaffold] [--content <file>] [--out <file>]` | Offline. `--scaffold` pre-fills `overview/content.json` from the run's files; the build reads intents, routes, versions, fields, codes, ids and test counts from those files, refuses while any TODO remains, and writes one self-contained HTML file |

Shared modules: `navigator-config.js` (reads and edits a Navigator
configuration, no network), `architect.js` (flow reads, publish, export and
import), `compass-state.js` (run state and its schema).

`<navigator-slug>` is the Navigator `name`, lowercased, runs of non-alphanumeric
characters replaced by one hyphen, trimmed. Same rule `ava-design` uses.

## Running `full`

Run the modes in order, and **stop at each handoff for explicit approval**
before moving on. A long chain is not a licence to skip confirmations; it is
where skipping them is most expensive.

**Autopilot** is the one exception, and only when the user asks for it ("proceed
without interruption using recommended suggestions"). Then take the recommended
option at each gate, log every such choice in `compass.json` `decisions`
([run-state.md](run-state.md)), and report them all at the end. It
still refuses anything irreversible the user has not approved in scope:
creating a CCA schema, creating flow outcomes, publishing an AVA to production
outside the approved set, and changing a published Navigator.

Carry forward between modes:

- `discover` → `intents`: the shortlisted destinations become asset hints.
- `intents` → `slots`: each intent's description decides whether it needs a slot.
- `slots` → `design`: the chosen CCA schema becomes the draft's `cca` entry, and
  each AVA's `proposedBindings` is bound before any production publish.
- `design` → `interrogate`: the approved draft, tested before anything is built.
- `interrogate` → `build`: the converged draft path.
- `build` → `tune`: the flow ids, the audit result and the routed AVAs' current versions.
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
