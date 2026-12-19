# Run State

One file, `compass.json`, lets a user stop after any mode and resume later
without being re-asked anything. It sits beside the draft so everything about
one Navigator is in one directory:

```
<workspace>/.ava-lifecycle/<navigator-slug>/compass.json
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

## Shape

Every key is optional except `name`, `slug` and `modes`. Write only what a mode
actually produced; absent means "not run yet", which is different from empty.

```json
{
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
    "overview":    {"ranAt": "2026-01-15T15:00:00Z", "artifact": "axl-sessions/AXL-acme/acme-front-door-overview.html"}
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
  "wrappers": {"queue": {"id": "...", "name": "Acme Billing"}, "wrapUpCodes": {"count": 25, "prefix": "ACME - ", "catalog": "org/wrap-up-codes.json"}},
  "knowledge": [{"id": "...", "name": "Acme Help KB", "articles": 42, "createdByRun": true}],
  "tts": {"engine": "Genesys Enhanced TTS", "voice": "en-US-AdamMultilingualNeural", "voiceHumanizerProvider": "plain"},
  "tuning": {"billing-assistant": "10 -> comfort 11 -> voice 12"},
  "flowIds": {"botFlowId": "...", "inboundCallFlowId": "...", "inboundCallFlowName": "...", "categoryId": "..."},
  "manualSteps": [
    {"what": "slot disambiguation", "status": "pending", "sheet": "slots/architect-build-sheet.md"},
    {"what": "phone number attachment", "status": "pending"}
  ]
}
```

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

### `proposedBindings`, `wrappers`, `tts`, `tuning`

What the run built around the Navigator: which CCA fields each AVA binds, the
wrapper queue and code catalogue, the TTS engine callers hear (read from the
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
- `knowledge`: each knowledge base the run created or routes to, with
  `articles` from its import report ("at import", not live).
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
