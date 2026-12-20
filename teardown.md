# Teardown

Mode `teardown`. Remove what a run created in the org, when a POV ends, a
Navigator is rebuilt from scratch, or a lab org needs cleaning. Never run it
because a build failed partway without asking; [design-build.md](design-build.md#when-a-build-fails)
covers that choice.

## The ledger

`created` in `compass.json` lists every org object the run made
([run-state.md](run-state.md)). Scripts that create things record themselves
(`ensure-queue.js`, `kb-fallback.js`). Record the rest as they happen:

```
node compass-status.js --navigator <dir> --from-build <saved build_navigator result>.json [--schema-created]
node compass-status.js --navigator <dir> --record wrapperFlow --id <id> --name "<name>"
```

Save the `build_navigator` result to `builds/<n>.result.json` before recording
from it. Pass `--schema-created` only when the build created the CCA schema
rather than reusing one.

Runs from before the ledger existed are read through the normalizer, which
infers flows, the category, the queue, wrappers, outcomes and knowledge from
older keys. Inferred items are listed but never deleted unless the user opts in
with `--include-inferred`, because an older key can't say whether the run
created the object or reused it.

## Plan, show, apply

```
node teardown.js --navigator <dir> [--include-inferred] [--only type,type] [--keep id,id]
```

The dry run reads every item live and sorts each one:

| Row | Meaning |
| --- | --- |
| would delete | Exists, selected, nothing outside the teardown uses it |
| BLOCKED | Something still uses it: a call route, a flow not being removed, a queue with members, or intents kept from a category being removed |
| keep | Not selected (inferred, `--keep`, or outside `--only`) |
| cannot | No delete endpoint: the CCA schema and flow outcomes |
| manual | Removed by hand: AVAs |
| gone | Already deleted |

Show the whole plan to the user and get an explicit yes for the "would delete"
rows. Then run the same command with `--apply`. It deletes in dependency order
(inbound call flow, Navigator, wrappers, data actions, knowledge, summary
settings, queue, wrap-up codes, milestones, intents, category), writes
`teardown/<date>/result.json`, and marks each deleted ledger entry with
`deletedAt`.

## What stays

Say these plainly, every time:

- **The CCA schema** is permanent. A later run can reuse it.
- **Flow outcomes** have no delete endpoint; they stay unless someone removes
  them in Architect.
- **AVAs** are deleted by hand in AI Studio, after checking no other flow routes
  to them.
- **Phone numbers and call routes** are removed by hand in Admin > Call Routing
  before the inbound call flow can go; the plan blocks the flow until then.
- **A queue with members** is blocked unless `--force-queue`; ask first, since
  agents lose a queue they work.
- **Wrap-up codes** may be shared with other queues. They are inferred from the
  catalog by name; check them before including them.
- **Knowledge** reused or extended by the run is never deleted, only knowledge
  marked `createdByRun`. Articles the run added to an existing knowledge base
  stay.

Record the result in `compass.json` (`modes.teardown`) and report what was
deleted, what failed, and every item left in the org with its reason.
