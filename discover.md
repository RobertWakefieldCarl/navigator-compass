# Discover

Mode `discover`. Answers two questions before any intent is written: **what
does this org route today**, and **what should the Navigator route to**.

Everything here is read-only against the org. Nothing is created.

## When to run it

Run it whenever the user cannot already name every destination with
confidence. Skip it only when they hand you a short, explicit asset list and
say they want nothing else considered — and say that you are skipping it.

## Step 1: Inventory the org

`gc-routing-optimization` already does the org-wide sweep. Use it; do not
re-implement an inventory.

```bash
node "<gc-routing-optimization dir>/scripts/gc-routing-optimization.js" preflight   --out-dir ".gc-optimization/<slug>"
node "<gc-routing-optimization dir>/scripts/gc-routing-optimization.js" inventory   --out-dir ".gc-optimization/<slug>"
node "<gc-routing-optimization dir>/scripts/gc-routing-optimization.js" export-flows --out-dir ".gc-optimization/<slug>" --types INBOUNDCALL,BOT
node "<gc-routing-optimization dir>/scripts/gc-routing-optimization.js" analyze     --dir ".gc-optimization/<slug>"
```

Preflight reports missing permissions as warnings. Pass them on and name the
analysis each one disables, rather than letting a section come back empty with
no explanation.

Stop and report if preflight says the connected org differs from an existing
`inventory.json` in that directory. That means the user is pointed at a
different org than they think.

Inventory the org's knowledge too, so `intents` and `build` start from what
exists rather than creating a duplicate:

```bash
node SKILL_DIR/knowledge-inventory.js --match "<brand>,<topic>" --navigator LIFECYCLE_DIR/<slug>
```

See [knowledge.md](knowledge.md) for what to offer from it.

## Step 2: Read today's routing

From `analyze`, pull out the things that decide a Navigator's shape:

- **Entry points.** Which inbound call flows actually receive traffic, and what
  each one does first. A Navigator replaces or fronts one of these.
- **Existing intent capture.** Any bot flow already running an Ask for Intent.
  Its intents are a candidate source — see [intent-sources.md](intent-sources.md).
- **Destinations.** Queues, bot flows, Guides and AVAs that current flows hand
  off to. These are the Navigator's candidate routing targets.
- **Dead ends.** Branches with no target, menus no caller reaches, flows with no
  inbound route. Worth reporting; they are often why a front door is being built.

For one specific flow the user cares about, `gc-callflow-test` goes deeper —
it fetches the flow and its children, lints it, and simulates scenarios:

```bash
node "<gc-callflow-test dir>/gc-callflow-test.js" fetch   --flow-id <uuid> --depth 3
node "<gc-callflow-test dir>/gc-callflow-test.js" inspect --dir .flow-lifecycle/<slug>/
```

Use it when the question is "what does this flow actually do", not "what exists
in the org". Do not run it across the whole inventory; it is depth, not breadth.

## Step 3: Search for routing destinations

This is the step that produces the shortlist. Search all three asset kinds —
a Navigator can route to any of them, and users routinely forget one:

| Kind | Found via | Must be |
| --- | --- | --- |
| AVA | `list_resources(resource_type="ava")` | Published, with a `latestProductionReadyVersion` |
| Guide | `list_resources(resource_type="guide")` | Published |
| Bot flow | `list_resources(resource_type="botflow")` | Published, and `type` must be `BOT` (voice), not `DIGITALBOT` |

Three rules that catch real mistakes:

1. **A `TestReady`-only AVA is not routable.** There is no fallback to a saved
   version. Report it as unpublished and let the user publish or drop it.
2. **A digital bot flow is not routable from a voice Navigator.** `DIGITALBOT`
   is an error at preview, not a warning. Catch it here instead.
3. **Name matches are hints, not answers.** Brand names drift — an assistant for
   "Genesys Gardens" may be named "AXL - Hospitality - Stay Management". When a
   search for the brand returns nothing, widen it and show the user the
   candidates rather than reporting the asset missing.

Verify the shortlist with **one batched dispatch** to the
`ava-navigator-researcher` sub-agent, which resolves each hint, writes a real
description from the asset's own definition, and reports published status. Do
not dispatch per asset. Do not continue past any `not_found`, `ambiguous` or
`unpublished` result.

## Step 4: Confirm with the user

Present the shortlist as a table: name, kind, published, and the researcher's
description. Then ask explicitly which ones the Navigator should route to.
Resolved is not the same as wanted.

Flag anything the inventory found that the user did not mention, and anything
they mentioned that the inventory could not find. Both are more interesting
than the matches.

## Step 5: Record and hand off

Write the confirmed list to `destinations` in `compass.json`
([run-state.md](run-state.md)) so `intents` does not re-resolve them.

If `analyze` produced a `navigator-plan.json`, `gc-routing-optimization` can
turn it straight into draft files:

```bash
node "<gc-routing-optimization dir>/scripts/gc-routing-optimization.js" navigator-drafts --dir ".gc-optimization/<slug>"
```

Treat that output as a **starting proposal**, never as a finished draft. It is
built from flow structure, not from what callers actually say, so its intent
descriptions and example phrases still have to go through
[intent-sources.md](intent-sources.md) and user approval.

## Reporting

Give the detailed report path and let the user open it:

```bash
node "<gc-routing-optimization dir>/scripts/gc-routing-optimization.js" detailed-report --dir ".gc-optimization/<slug>"
```

Lead with the destination shortlist, since that is what the next mode needs.
Keep the broader routing findings as supporting detail, and offer them as their
own piece of work if they are substantial — fixing an org's routing is not part
of standing up a Navigator, and merging the two makes both harder to approve.
