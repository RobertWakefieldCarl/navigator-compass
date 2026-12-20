# Demo

Mode `demo`. Produces a shareable end-to-end demo of the Navigator and the
assistants behind it.

**`ava-poc-demo` is the source of truth** for building each demo: recording,
brand capture, the digital and voice channels, and the output bundle. Read its
SKILL.md and follow it. This file covers what is specific to demoing a
*Navigator* rather than a single AVA.

## What can and cannot be recorded

`ava-poc-demo` records a real conversation against a **published AVA** using the
`cicero_*` session tools, then renders it.

**There is no tool that records a conversation through a Navigator bot flow.**
Cicero sessions target an AVA directly. The Navigator's classification and
routing happen in Architect, which nothing here can drive.

So an end-to-end Navigator demo is **composed**, not captured in one pass:

| Part | How it is produced |
| --- | --- |
| The caller is heard and routed | Framing you author, from the intent design |
| The assistant handles the request | Really recorded by `ava-poc-demo` |

Say this plainly to whoever presents it. A demo that implies the routing was
captured live will not survive the first question about it, and the recorded
half is strong enough that it does not need the help.

The only way to show real routing is a live test call once a phone number is
attached. Offer that as the companion to the demo, not as part of it.

## Choose the journeys

A Navigator with twelve intents does not need twelve demos. Pick **three to
five journeys** that each show something different, and get the user to confirm
them before any recording:

- The **clearest win** — the intent with the strongest automation story.
- A **different destination**, to show routing actually discriminates.
- A **slot or disambiguation path** if [slots.md](slots.md) designed one, since
  that is the part people doubt.
- An **unlinked intent** or a fallback, if the user wants the honest edge shown.

Prefer journeys whose destination AVA has good mock data. A demo is only as
good as the data behind it, and an AVA with thin mocks will produce a thin
recording no matter how important the intent is.

Build the mock data sheet before choosing:

```
node mock-sheet.js --navigator <dir>
```

It writes `demo/mock-sheet.html`: for each routed assistant, the intents that
reach it and, per data action, the inputs its mocks recognise, what each returns,
and what any other value gets. It shows at a glance which assistants have rich
mocks and which have none, and it gives the presenter the exact values to say,
in a recording or on a live test call, so the demo never lands on the "anything
else" answer by accident. Actions with no local mock file are named with the
inputs they ask for.

## Record each journey

Record each journey as its own Cicero session against that journey's destination
AVA, then stitch them into **one** `ava-poc-demo` recording: a `navigator` block
with one `routes` entry per journey, `role: "navigator"` turns at the start of
each call, a `role: "system"` separator ("Call 2 · …") between calls, `speaker`
on every agent turn and an `avas` list. See the **ava-poc-demo** `navigator.md` reference.

1. **Author only the flow's configured words for the Navigator.** Read the
   greeting from the bot flow's latest configuration. The Agentic Ask for
   Intent's follow-up question is generated at runtime and cannot be shown; say
   so in the disclaimer rather than inventing one. Confirm the bot flow's real
   name with `list_resources(resourceType: 'botflow')`; it is usually the
   Navigator name plus " - Navigator".
2. **Open each call with the caller's words to the front door** — the utterance
   that classifies to the intent — so the recording reads as a continuation of
   the routing.
3. **Seed exactly the start context the Navigator passes**: `caller_request`
   plus the CCA fields that AVA binds, and nothing the path cannot supply
   ([routed-avas.md](routed-avas.md)). A demo that shows the AVA re-asking is
   demonstrating the bug.
4. **Include a knowledge lookup** in at least one journey. It is the part of a
   catch-all assistant people most want to see.

Build **both channels** unless the user narrows it. Voice costs no extra
recording, and a Navigator is usually a voice front door, so the call video is
normally the more convincing artifact. State that the demo's synthesized voices
are not the TTS engine callers hear (`compass.json` `tts`).

**Each channel ships its own video.** A both-channel demo is five deliverables,
and a missing one is a missing deliverable, not a choice:

| Deliverable | Path under `poc-demo/` | `ava-poc-demo` step |
| --- | --- | --- |
| Demo page | `demo.html` | 5 |
| Call video | `assets/call-demo.mp4` | 4v |
| Digital replay video | `assets/digital-demo.mp4` | 5d (`render-digital.mjs`) |
| Transcript | `transcript.md` | 5 |
| Bundle | `demo.zip` | 7 |

The digital replay was skipped twice when `ava-poc-demo` listed it as
optional. It no longer does, and its `verify-demo.mjs` fails a digital channel
without `digital-demo.mp4`; skip it only when the user declines it, and then
pass `--no-digital-video` and say so.

### Size budget

A multi-call Navigator demo produces long videos. Run both estimates first
(`build-voice-video.mjs --estimate`, `render-digital.mjs --estimate`). For a
reference point, a two-call demo came to a 295 s call video (15.7 MB at crf 28)
and a 117 s digital replay (6.4 MB), so `demo.zip` was 29.8 MB.

Above 20 MB the bundle will not go by email. Hand it off as a link and offer the
digital replay MP4 as the attachment. Raising the call video's crf to squeeze
the bundle under the limit is the user's call; do not do it unasked.

**After Contact inputs** for a Navigator demo live in two places: the created
codes in `org/wrap-up-codes.json` and each wrapper's
`wrappers/<key>/summary-setting.json`. Stage both into one folder and pass
`after-contact.mjs --session <folder>`; the session's older plan file may list
names that were never created.

When reviewing the call video, check that a "Call N" separator is not spoken and
that every action card sits on the right line. Both were `ava-poc-demo` bugs,
fixed 2026-12-18. The on-screen live-call timer still runs across calls; mention
it when handing off.

## Assemble and frame

The demo lands under `axl-sessions/AXL-<customer>/poc-demo/`. Give it a frame
so it reads as one story:

- Open with the front door: what the caller hears, and the intents it covers.
- One chapter per journey: the caller's words, the intent matched, the
  destination, then the assistant's conversation.
- Close with what is real, what is mocked, and what is still manual — pulled
  from `manualSteps` in `compass.json` ([run-state.md](run-state.md)).

If the user wants one polished customer-facing document rather than a set of
demo pages, `ava-final-use-cases` builds that from the same material. Offer it;
do not assume it.

## Honesty rules

These are not optional, and they are what makes the demo usable in front of a
customer:

- **Data Action responses are mock data** unless the AVA is wired to live
  endpoints. Label it.
- **Routing is framing, not recording.** Covered above.
- **A demo is not a test.** Point at [interrogate.md](interrogate.md) for
  accuracy evidence. They answer different questions and a demo should not be
  offered as proof the design works.
- **Never show an unpublished or `TestReady` AVA as production.**
- **Record verbatim.** If an assistant says something odd (a greeting that
  promises a lookup and then waits), keep it and route it to `ava-critique`.

## Closing out

Run `verify-demo.mjs` after the last render and before packaging; it is what
catches a missing video. Record the journeys, `bundle`, `callVideo` and
`digitalVideo` in `compass.json` ([run-state.md](run-state.md)). Hand the mock
data sheet to whoever presents or places the live test call.

Give the user every deliverable in the table above, with each video's duration
and size and the bundle size, say which channels were built, and name the
single next step that makes it real: attach a phone number and place a test
call. Then offer [overview.md](overview.md).
