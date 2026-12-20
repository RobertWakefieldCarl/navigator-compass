# Interrogate

Mode `interrogate`. Stress-tests the intent design and reports accuracy.

**`ava-navigator-interrogator` is the source of truth** for everything
mechanical: generator and classifier sub-agent prompts, the run folder layout,
`validate_test_set.py`, `prepare_blind.py`, `score.py`, triage rules, the
stopping rule, and the report. Read its SKILL.md and reference files and follow
them exactly. Do not reimplement scoring or re-derive the defaults.

This file covers only what Navigator Compass adds: deciding **when** fixes get
applied, and wiring the result back into the rest of the workflow.

## Run it on the draft, before the build

Interrogate the approved draft before `build_navigator` runs. The classifier
sub-agents need only what the deployed classifier would see: each intent's
name, description and example phrases, which the draft already holds. A weak
description found now is an edit to the draft and a new preview. Found after
the build, it is a new pair of flows, because `build_navigator` never updates
the live ones ([design-build.md](design-build.md#rebuilding-later)).

Point the interrogator at the draft's intents as the intent definitions and
name the draft version in the run folder (`draft-v2`). After the build, one
short confirmation round against the deployed category is enough, unless
the build changed something.

## Real caller phrasings from monitoring

Once the Navigator has taken calls, `monitor-navigator.js` writes
`unmatched.json`: what callers actually said that matched nothing or needed a
clarifying question ([monitor.md](monitor.md)). Use it as an extra phrasing set.
Label each utterance with the intent the caller meant before blinding; the ones
that fit no intent are out-of-scope probes, not misses. Never paste them into
descriptions or example phrases.

Two mechanics to get right when driving it:

- `validate_test_set.py`, `prepare_blind.py` and `score.py` sit at the
  interrogator skill's **root**, not in `scripts/`. Call them as
  `<interrogator skill dir>/<script>.py`.
- **Persist the generators' ambiguity lists.** A generator returns its flagged
  utterances only in its reply. Tell each generator to also write
  `labeled/parts/<lang>-<batch>.ambiguity.json`, and record each settlement (keep,
  relabel or drop, with the reason) in `labeled/ambiguity-review.json` before
  blinding.

## Ask the mitigation question first

Before generating a single utterance, ask how findings should be handled. Ask
it **up front**, not when the first miss appears — the answer changes the run
folder layout, so retrofitting it means redoing work.

> **When should I fix what I find?**
>
> - **Fix as I go** — after each round, apply the description and example-phrase
>   changes, re-test, and repeat until it converges. You see one final report
>   with the progression in it.
> - **Report first** — run once, bring you everything, and change nothing until
>   you have decided which fixes to take.

Also tell them what each costs, because the difference is large and not
obvious: a round is roughly 20 to 25 utterances per intent per language, so a
23-intent bilingual Navigator is about a thousand classifications per round.
Fix-as-you-go typically runs three or four rounds.

Default to **report first** if the user does not care. It is the cheaper, more
reversible answer, and converging on a design the user has not seen is a poor
trade.

## Fix as I go

This is the interrogator's tuning loop, run to convergence:

1. Round 1 against the approved draft (before the build) or the live design.
   Score, triage, write findings.
2. Apply `next_changes` to a **draft** snapshot — `v2-r1`, `v2-r2` — never to
   the published Navigator.
3. Validate each candidate with `preview_navigator`.
4. Reclassify with **fresh** classifier sub-agents. Never resume one across
   rounds; a classifier that has seen a previous round is contaminated.
5. Repeat until converged or `max_tuning_rounds` is reached.
6. Build **only** the converged draft, through
   [design-build.md](design-build.md), then re-score so the report carries the
   published flow ids.

Two boundaries hold regardless of how enthusiastic the loop gets:

- **Only intent descriptions and example phrases are in scope.** Adding,
  removing, renaming or re-routing an intent is a design change. Bring it to
  the user and go back to [intent-sources.md](intent-sources.md).
- **Never paste test utterances into descriptions or example phrases.** It
  inflates the next round's score and teaches nothing. This is the easiest rule
  to break while chasing convergence.

Check in if the loop stops improving. Three rounds of flat accuracy means the
problem is the intent set, not the wording.

## Report first

Stop at the report. Present the verdict, accuracy per language, routing
accuracy, and every open miss with the description clause that caused it.

Then let the user choose which recommendations to take, as a list of specific
changes rather than a yes-or-no on the whole set. Applying the accepted subset
is a new `interrogate` run with the fix-as-you-go answer, starting from the
edited snapshot in a **new run folder**. Never reshuffle or regenerate a test
set mid-iteration.

## Always say what this does not test

The report simulates the classifier with sub-agents that see only what the
deployed classifier sees. **No available tool calls the Genesys runtime
classifier.** Say so in every handoff, every time, including when the score is
excellent.

What a high score does not cover: the live classifier's own behaviour, whether
routing actually reaches the asset, CCA fill from real speech, the greeting
sequence, and anything a caller hears. Recommend live calls once a phone number
is attached, offer [diagnose.md](diagnose.md) for what to listen for, and
[monitor.md](monitor.md) to read what real calls did.

## Closing out

Record the round, verdict and report path in `compass.json`
([run-state.md](run-state.md)), with `utterances`, `correct` and
`routedCorrect` as counts from the score output. Give the report path and lead
with the verdict, quoting counts ("658 of 660") alongside any percentage.

Then name what is still outstanding, separating intent-design items from
everything else — phone number attachment, manual Architect work, CCA import.
A converged report is routinely mistaken for a finished Navigator.
