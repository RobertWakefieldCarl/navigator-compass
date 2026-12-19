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
| `discover` | Inventory the org and shortlist routing destinations |
| `intents` | Source the intent list from assets, a bot flow, a document or a website |
| `slots` | Design CCA slots and post-intent disambiguation |
| `design` / `build` | Preview the Navigator draft, then build the two flows |
| `interrogate` | Stress-test the intent design and report accuracy |
| `tune` | Empathy, comfort and voice tuning on every routed AVA |
| `diagnose` | Audit a Navigator that is already live |
| `demo` | End-to-end demo page, call video and digital replay |
| `overview` | One self-contained HTML document of what the Navigator does |
| `full` | All of the above in order, stopping for approval at each handoff |

Bundled scripts (run as `node <SkillDir>/<script>`):

```text
node "<SkillDir>/build-cca-schema.js" --spec <spec.json> [--create]
node "<SkillDir>/bind-start-context.js" --plan <bind-plan.json> [--apply]
node "<SkillDir>/build-overview.js" --navigator <navigator-dir> [--scaffold]
```

All three are dry runs unless `--create` or `--apply` is passed. See **SKILL.md** for the full
workflow, the non-negotiables and what still has to be done by hand in Architect.
