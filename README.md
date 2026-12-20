# navigator-compass

Arena-packaged skill that runs the whole lifecycle of a Genesys Cloud Navigator: one intent-routed
front door (an Agentic Ask for Intent bot flow plus the inbound call flow that calls it) and the
AVAs, Guides and bot flows behind it.

## Install

**Windows**

```powershell
.\install.ps1 -DestinationRoot "<path-to-skills>\navigator-compass"
```

**macOS / Linux**

```bash
DESTINATION_ROOT="<path-to-skills>/navigator-compass" ./install.sh
```

Requires Node.js 22+ and the `user-ava-harness` MCP server configured with Genesys Cloud OAuth
client credentials and `AVA_HABITAT`. The `interrogate` mode also needs Python 3.9+, and the
`demo` mode needs Playwright, ffmpeg and a speech-engine key. Install **ava-navigator** alongside
it; the other sibling skills are needed only by the modes that use them (see **SKILL.md**).

## Quick start

Ask the agent to use **navigator-compass**. It opens by asking which mode to run:

| Mode | What it does |
| --- | --- |
| `discover` | Inventory the org, its knowledge, and shortlist routing destinations |
| `intents` | Source the intent list from assets, a bot flow, a document or a website |
| `slots` | Design CCA slots and post-intent disambiguation |
| `design` | Preview the Navigator draft and decide how callers reach a person |
| `interrogate` | Stress-test the intent design, on the draft before build or on the live flow |
| `build` | Build the two flows and audit them, or change a published Navigator with a diff and a rollback file |
| `tune` | Empathy, comfort and voice tuning on every routed AVA, then repin |
| `diagnose` | Audit a live Navigator and fix what the audit finds |
| `monitor` | What real calls did: outcomes, intents picked, unmatched caller words |
| `demo` | End-to-end demo page, call video, digital replay and a mock data sheet |
| `overview` | One self-contained HTML document of what the Navigator does |
| `teardown` | Remove what the run created, from a dry-run plan |
| `full` | Discover through overview in order, stopping for approval at each handoff |

Wherever knowledge is needed, the skill first lists what the org already has and lets you reuse
it, add to it or create new, from your documents or the company website (**knowledge.md**).

Bundled scripts (run as `node <SkillDir>/<script>`), for example:

```text
node "<SkillDir>/compass-status.js" --navigator <navigator-dir>
node "<SkillDir>/knowledge-inventory.js" --match "<brand>,<topic>" --navigator <navigator-dir>
node "<SkillDir>/navigator-flow.js" read --flow "<navigator>"
node "<SkillDir>/audit-navigator.js" --flow "<navigator>" --deep --navigator <navigator-dir>
node "<SkillDir>/monitor-navigator.js" --navigator <navigator-dir> --days 7 --wrappers
node "<SkillDir>/teardown.js" --navigator <navigator-dir>
```

Every script that changes the org is a dry run unless `--apply` (or `--create`) is passed. See
**SKILL.md** for the full script list, the workflow, the non-negotiables and what still has to be
done by hand in Architect.

## License

MIT. See **LICENSE**.
