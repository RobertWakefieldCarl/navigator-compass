# Monitor

Mode `monitor`. What real calls did inside a live Navigator, read from Genesys
Cloud analytics. Use it after the phone number is attached and calls have come
in, before tuning anything on opinion. Read-only.

Interrogation ([interrogate.md](interrogate.md)) tests the intents with
phrasings you wrote. Monitoring shows the phrasings callers actually used, and
feeds the ones that failed back into interrogation.

## Run it

```
node monitor-navigator.js --navigator <navigator dir> [--days 7] [--wrappers]
node monitor-navigator.js --flow <bot flow id|name> --from <ISO> --to <ISO>
```

It reads the bot flow's reporting turns (one per question and answer), groups
them into sessions, and writes `report.json`, `sessions.json` and
`unmatched.json` to `<navigator dir>/monitor/<date>/`. `--wrappers` also reads
the turns of every wrapper flow the Navigator calls and joins them on the
conversation id. It records `modes.monitor` in `compass.json`.

## Read the report

**How sessions ended**

| Outcome | Meaning | Look at |
| --- | --- | --- |
| Routed to an intent | The classifier picked an intent | The intent table |
| Matched nothing | The last answer was a no-match | `unmatched.json`; the Max No Matches path |
| Asked for an agent | The caller asked for a person | Whether an intent should own that |
| Caller never spoke | Every answer was silence | The inbound call flow and the line, not the intents |
| Error | The ask failed, or an unwired path fell through to the error line | `audit-navigator.js` for unwired paths |
| Hung up while asked | No end recorded | A clarifying question or reprompt that lost them |

Read sessions by channel. Ones with no calling flow came from the preview or a
test harness and have no conversation id, so they can't be joined to the
wrappers. Judge routing on `InboundCall` sessions.

**Intents picked.** The count, how many needed a clarifying question first, and
up to five things callers said. "No traffic" lists intents nobody reached; over a
short interval that proves nothing, but an intent with no traffic over weeks is
a candidate to merge.

**Caller words that matched nothing or needed a clarifying question.** Real
phrasings, short ones especially ("Renewal", "Delivery", "Returns"). They go to
interrogation as a new phrasing set: classify them blind against the deployed
descriptions, then decide whether a description needs the phrase or the caller
meant something the Navigator doesn't offer.

**Wrapper flows.** Per wrapper: sessions routed there by the Navigator, how many
of those the wrapper saw for the same conversation, how the wrapper sessions
ended, and the AVA's tool calls and guardrail events. Routed sessions the
wrapper never saw point at the Call Bot Flow action; wrapper sessions from other
intents mean a description is pulling callers it shouldn't.

**AVAs called directly** by the Navigator appear as AVA turns inside its own
sessions.

## Patterns seen on real Navigators

- **Most sessions silent.** On one line, four of six calls heard no speech at
  all and a fifth ended in the error line after four silences. That is a line
  or call-flow problem and an unwired Max No Inputs path, not an intent problem.
- **One-word answers.** Callers answering the opening question with a single
  word ("Parts", "HCI", "Outage") are mostly routed well; the ones that fail
  ("Renewal", "Delivery") show which descriptions lack the everyday word.
- **Colours, greetings and other noise** ("Blue", "Hello? Anybody?") are tests or
  confused callers. Don't tune descriptions to them.

## What to do next

- Unmatched phrasings: [interrogate.md](interrogate.md) with `unmatched.json`.
- Unwired paths, stale pins, missing caller words:
  `audit-navigator.js --flow <id> --deep`, then the fix ops it writes.
- Description or apology changes: [tune.md](tune.md).
- AVA behaviour after routing (guardrails, tool failures): the AVA's own
  evaluation (`ava-evaluate`), not the Navigator.

Report the interval, the session counts by outcome, the top intents, the
unmatched count, and any wrapper that saw fewer sessions than were routed to it.
