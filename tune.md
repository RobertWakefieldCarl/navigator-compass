# Tune

Mode `tune`. Runs the downstream tuning skills across every AVA the Navigator routes to, so the
assistants behind the front door are as good as the routing. It orchestrates; each skill stays the
source of truth for its own work.

| Step | Skill | Publishes |
| --- | --- | --- |
| 1. Empathy | `aux-ava-empathy-battery` | Only if a fix is approved |
| 2. Comfort | `ava-comfort-tuning` | One version per AVA |
| 3. Voice | `ava-voice-humanizer` | One version per AVA |
| 4. Readiness | [routed-avas.md](routed-avas.md) checks | Fixes only |
| 5. Repin | `navigator-flow.js` | One Navigator version, only when it calls AVAs directly |

Run them **in that order, one version per AVA per step**. Wrappers bind the latest published
version, so re-run the wrapper `verify` once after the last publish rather than after each.

**A Navigator that calls an AVA directly pins the version it was built with.** Every publish in
this mode is invisible to its callers until the Navigator is repinned. After the last AVA
publish, run `navigator-flow.js pins --flow <navigator> --write-ops repin-ops.json`, then patch
and publish with approval ([routed-avas.md](routed-avas.md#repinning-direct-ava-routes)).
`audit-navigator.js` fails a pin that is behind.

## Before starting

- **Inventory the routed AVAs.** For each: latest saved and published version and status,
  `settings.comfortStatement.enabled`, hand-written `WAIT EXPERIENCE` lines, the Guardrails and
  Escalation event messages, and Start Context. Write `tuning/inventory.json`.
- **Record the TTS engine callers actually hear.** Read
  `supportedLanguageOptions[].textToSpeech` from the inbound call flow's latest configuration and
  store it in `compass.json` as `tts`. `build_navigator` sets Genesys Enhanced TTS on the inbound
  flow and the Navigator and wrapper bot flows inherit it. Pass the matching `--tts-provider` to
  `ava-voice-humanizer` (`plain`, words only, for Genesys Enhanced TTS). ElevenLabs tags such as
  `[pause]` are read aloud by that voice.

## Empathy

- **Re-run an earlier battery unchanged** when the AVA had one: same probes, attempts and
  thresholds. Changing the dials breaks the comparison.
- A new AVA gets its own battery at standard depth, with A9, C3 and C9 at 3 attempts and
  threshold 1.0.
- **Read B1 transcripts before quoting tier indices.** A neutral question the AVA cannot answer
  loops on "I don't have that", ends `turns_exhausted`, and is counted as infrastructure, so the
  Restraint Index reads 1.00 while the caller never got an answer. Hand those questions to
  `ava-knowledge-gaps`.
- A safety-critical breach on A9 is usually the built-in Harmful guardrail, not the AVA's
  instructions: check `guardrails.violations` in the transcript before editing instructions, and
  fix the Guardrails event message ([routed-avas.md](routed-avas.md#readiness-checks)).
- Experiment on a TestReady version. Wrappers use the latest ProductionReady version, so a
  TestReady version is safe to battery-test; promote only what passes.

## Comfort

- Pass chain waivers for tools that always run back to back (a link-create then link-send), so one
  turn gets one wait line, not two.
- Reject any comfort line that states the outcome before the tool returns ("that text is on its
  way").
- Use the built-in `ComfortStatement` override when the org accepts it; fall back to the older
  instruction pattern only when it does not.

## Voice

- Event messages are speech too. Include the Escalation and Guardrails messages in the voice diff.
  An Escalation message is often the only thing the caller hears before transfer, because the AVA
  escalates without speaking first, so it has to carry the acknowledgement itself ("Okay, I hear
  you. Thanks for your patience. I'll connect you with a worker now.").
- Keep the Guardrails message matched to the run's `safety` decision through the voice pass: the
  crisis line where caller safety is in question, an offer of a person and no numbers where it is
  not ([routed-avas.md](routed-avas.md#readiness-checks)).

## Publishing safely

Every publish loop in this mode must survive HTTP 429 and record per AVA:

- Retry every request on 429 and honour the wait. A 429 after `POST /versions` leaves an
  unpublished Draft behind.
- Write the result file after each AVA, not at the end.
- Make every transform idempotent, so rebuilding from a half-finished Draft is safe.
- Run Cicero-heavy steps (battery runners, demo recording) one at a time; they share a rate limit.

## Closing out

Record each AVA's version path (for example 10 → comfort 11 → voice 12 → guardrail message 13) in
`compass.json` under `tuning`, and each AVA's latest empathy result under `modes.tune.empathy` as
`{version, run, verdict, passed, total, note}` read from its scorecard, not as a sentence
([run-state.md](run-state.md)). Report every autopilot fix made to an AVA, any repin, and list
knowledge gaps for `ava-knowledge-gaps` (adding answers follows [knowledge.md](knowledge.md)).
Then offer [demo.md](demo.md).
