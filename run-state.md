# Run State

One file, `compass.json`, lets a user stop after any mode and resume later
without being re-asked anything. It sits beside the draft so everything about
one Navigator is in one directory:

```
LIFECYCLE_DIR/<navigator-slug>/compass.json
```

## Reading it first

Before the first mode writes anything, look for `compass.json`.

- **Present:** summarise what has already been done (`modes` plus the decision
  summary) and ask whether to continue from there or start a new Navigator.
  Never silently resume, and never silently overwrite.
- **Absent:** this is a new Navigator. Collect the `name` and `language` before
  any mode runs, since the slug depends on the name.

If the user names a different Navigator than the one in the file, use that
Navigator's own slug directory. One directory per Navigator, never shared.

## Checking it

`compass.schema.json` defines the shape, and `compass-status.js` reads the file
through it:

```
node compass-status.js --navigator <dir>              where the run stands
node compass-status.js --navigator <dir> --check      exit 1 when the file does not validate
node compass-status.js --navigator <dir> --normalize  show how an older file would be upgraded (--write applies it)
```

Files written by older versions are read through a normalizer (string
decisions, the old `wrappers` and `supporting` keys, object-valued
`knowledge`), so every script sees the current shape. Scripts that write to the
file upgrade it the first time and keep the original as
`compass.<time>.bak.json`.

## Shape

Every key is optional except `name`, `slug` and `modes`. Write only what a mode
actually produced; absent means "not run yet", which is different from empty.

```json
{
  "schemaVersion": 2,
  "skillVersion": "1.4.1",
  "name": "Acme Front Door",
  "slug": "acme-front-door",
  "language": "en-US",
  "modes": {
    "discover":    {"ranAt": "2026-01-14T10:02:00Z", "artifact": "discovery/routing-map.html"},
    "intents":     {"ranAt": "2026-01-14T11:40:00Z", "source": "botflow", "count": 23},
    "slots":       {"ranAt": "2026-01-14T12:15:00Z", "artifact": "slots/architect-build-sheet.md"},
    "design":      {"ranAt": "2026-01-14T13:00:00Z", "draft": "3.json", "preview": "3.html"},
    "build":       {"ranAt": "2026-01-14T13:30:00Z"},
    "interrogate": {"ranAt": "2026-01-15T09:00:00Z", "round": "v1", "utterances": 500, "correct": 493, "routedCorrect": 496, "accuracy": 0.986},
    "tune":        {"ranAt": "2026-01-15T12:00:00Z", "steps": ["empathy", "comfort", "voice"],
                    "empathy": {"billing-assistant": {"version": "11.0", "run": "eval-run-2026-01-15-empathy-001", "verdict": "pass", "passed": 6, "total": 6}}},
    "demo":        {"ranAt": "2026-01-15T14:00:00Z", "bundle": "axl-sessions/AXL-acme/poc-demo/demo.zip",
                    "callVideo": "axl-sessions/AXL-acme/poc-demo/assets/call-demo.mp4",
                    "digitalVideo": "axl-sessions/AXL-acme/poc-demo/assets/digital-demo.mp4"},
    "overview":    {"ranAt": "2026-01-15T15:00:00Z", "artifact": "axl-sessions/AXL-acme/acme-front-door-overview.html"},
    "monitor":     {"ranAt": "2026-02-02T09:00:00Z", "interval": "...", "sessions": 412, "routed": 351, "unmatched": 38, "report": "monitor/2026-02-02"}
  },
  "runMode": "autopilot",
  "decisions": [
    {"gate": "intents", "took": "broaden to 30 from website and peers", "by": "user"},
    {"gate": "comfort", "took": "built-in ComfortStatement override", "by": "autopilot"}
  ],
  "destinations": [
    {"kind": "ava", "id": "...", "name": "Billing Assistant", "published": true}
  ],
  "cca": {"schemaId": "...", "schemaName": "AcmeContext", "decision": "accepted-with-reword", "created": false},
  "proposedBindings": {"billing-assistant": ["caller_request", "account_number"]},
  "safety": {"relevant": false, "why": "billing and account help; no caller health or safety at stake", "by": "user"},
  "escalation": {
    "decision": "wrappers",
    "queue": {"id": "...", "name": "Acme Billing", "createdByRun": true},
    "wrapUpCodes": {"count": 25, "prefix": "ACME - ", "catalog": "org/wrap-up-codes.json", "assignedTo": "Acme Billing"},
    "wrappers": [{"key": "billing", "flowId": "...", "name": "Acme Front Door - Billing Assistant"}]
  },
  "knowledge": [{"id": "...", "name": "Acme Help KB", "kind": "knowledgeBase", "articles": 42, "createdByRun": true, "contentFrom": "website", "usedBy": ["Billing Assistant"]}],
  "tts": {"engine": "Genesys Enhanced TTS", "voice": "en-US-AdamMultilingualNeural", "voiceHumanizerProvider": "plain"},
  "tuning": {"billing-assistant": "10 -> comfort 11 -> voice 12"},
  "flowIds": {"botFlowId": "...", "inboundCallFlowId": "...", "inboundCallFlowName": "...", "categoryId": "..."},
  "builds": [
    {"at": "2026-01-14T13:30:00Z", "how": "build_navigator", "flowId": "...", "toVersion": "1.0"},
    {"at": "2026-01-16T10:00:00Z", "how": "navigator-flow", "flowId": "...", "fromVersion": "1.0", "toVersion": "2.0",
     "rollbackConfig": "flows/acme-front-door-navigator.v1.0.config.json", "changes": ["wire Failure -> Navigator Error"]}
  ],
  "created": [
    {"type": "botFlow", "id": "...", "name": "Acme Front Door - Navigator", "at": "...", "by": "build_navigator"},
    {"type": "queue", "id": "...", "name": "Acme Billing", "at": "...", "by": "ensure-queue.js"}
  ],
  "manualSteps": [
    {"what": "slot disambiguation", "status": "pending", "sheet": "slots/architect-build-sheet.md"},
    {"what": "phone number attachment", "status": "pending"}
  ]
}
```

### `escalation`

How a caller who needs a person reaches one: `decision` from design-build Step
3a (`wrappers`, `inbound-transfer`, `existing-destinations` or
`accept-disconnect`), the queue and whether the run created it, the wrap-up code
catalogue, and each wrapper flow. `ensure-queue.js` writes `queue`.

### `safety`

Whether a caller's health or safety can be in question, from design-build Step
3b: `relevant`, `why`, and when relevant the `emergencyNumbers` and
`crisisNumbers` (US defaults `["911"]` and `["988"]`) and optionally
`crisisService`. When `relevant` is false, no emergency or crisis number
appears in any line, Guardrails message, instruction or test.
`audit-navigator.js`, the guardrail turn, and the interrogator's `safety`
config all read it. A healthcare run looks like:

```json
"safety": {"relevant": true, "why": "hospital system; callers may describe symptoms", "emergencyNumbers": ["911"], "crisisNumbers": ["988"], "by": "user"}
```

### `builds`

Every version of the Navigator the run published: `build_navigator` builds and
each `navigator-flow.js` publish, with the version it replaced, the rollback
file and the ops applied. `navigator-flow.js publish --navigator` appends these.

### `created`

The ledger of org objects the run made, which `teardown.js` plans from. Scripts
that create something record it; record the rest with `compass-status.js
--record` or `--from-build` ([teardown.md](teardown.md)). `permanent` marks what
the platform cannot delete, and `deletedAt` what teardown removed.

### `destinations`

What `discover` shortlisted and the user confirmed, in the shape the
`ava-navigator-researcher` sub-agent returns. `intents` reads this instead of
re-resolving assets. An asset here is **already verified**; do not re-dispatch
it unless the user changes it.

### `runMode` and `decisions`

`runMode` is `guided` (the default: stop at every handoff) or `autopilot`. In
autopilot every gate that took the recommended option appends a `decisions` entry
with `by: "autopilot"`, so the user can see afterwards exactly what was chosen for
them. Decisions the user made in either mode are logged with `by: "user"`.

### `proposedBindings`, `tts`, `tuning`

What the run built around the Navigator: which CCA fields each AVA binds, the
TTS engine callers hear (read from the
inbound flow, handed to `ava-voice-humanizer`), and each AVA's version path
through `tune`. Version paths are history, not live state; record them anyway,
because the next run's empathy comparison depends on knowing which version was
tested.

### Mode results: counts, verdicts, artifacts

What a mode measured or produced is history, so store it even though the
assets it describes keep changing:

- `interrogate`: `utterances`, `correct` and `routedCorrect` as **counts**, not
  only ratios. Documents then say "659 of 660" instead of rounding a stored
  0.9985 up to 99.9%.
- `tune.empathy`: one entry per AVA slug with the `version` tested, the `run`
  id, the `verdict`, `passed` and `total`, and a `note` for anything a reader
  would misread (a B1 knowledge gap scored as infrastructure, a single-probe
  re-run).
- `demo`: `bundle`, `callVideo` and `digitalVideo`.
- `knowledge`: each knowledge base, source or setting the run created, reused
  or added to, with `kind`, `articles` from its import report ("at import", not
  live), `createdByRun`, `reused` or `addedByRun`, `contentFrom` and `usedBy`
  ([knowledge.md](knowledge.md)).
- `monitor`: the interval, session counts and the report folder.
- `flowIds`: the inbound call flow's name as well as its id, since the build
  creates both.

### `manualSteps`

The single most important key. Every mode that produces something the user must
do by hand appends an entry, and nothing removes an entry except the user
confirming they did it. Carry the open ones into every mode's closing report, so
a step cannot be quietly forgotten between sessions.

## Writing it

Update `compass.json` at the **end** of each mode, after the user has approved
that mode's output. Writing it earlier records decisions that were never agreed.

Do not store anything a live lookup owns: asset versions, intent ids, published
status, schema fields. Those drift, and `preview_navigator` fills them from the
org on every run. Store the decision, not the derived value.
