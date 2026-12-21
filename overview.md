# Overview

Mode `overview`. Writes one clean, self-contained HTML document of everything
the Navigator and its routed assistants do: how a call moves, what the
Navigator understands and captures, where each reason for calling goes, what
each assistant does on a call, identity, knowledge, conversation and safety
rules, worker handoff, how it was tested, and what production still needs.

It is the document people ask for once the build is done ("a clean HTML
document of all that this Navigator and its assistants do"). Offer it at the
end of `full` and after `demo`; never assume it.

It is not the demo (a recorded conversation) and not `ava-final-use-cases` (a
production specification with Data Action schemas). It describes the deployed
design in plain language, for a reader who was not in the build.

## Facts come from files, narrative from content

`build-overview.js` splits the document in two, so the facts cannot
drift from the build:

| Read from the run's files | Written by you in `overview/content.json` |
| --- | --- |
| Intents, example phrases and routes (latest published `<n>.json`) | Hero title, lead and pills |
| Greeting and error line (the draft) | What the Navigator does and how its intents were chosen |
| Each assistant's name, version, tools and `_meta.cca_bound` (its `design-artifact.json`) | Each assistant's tagline, steps, identity, handoff and what it leaves to workers |
| CCA fields (the draft's `cca`) | Field labels and groups |
| Wrap-up codes (`org/wrap-up-codes.json`), queue, knowledge bases, flow ids, TTS (`compass.json`) | Identity, knowledge, conversation and handoff sections, code groups |
| Interrogation counts (`compass.json` `modes.interrogate`) | The testing narrative, next steps and limits |

The script checks that every intent appears in the routing table once, every
wrap-up code falls into exactly one group, every field group names a real CCA
field, and every routed assistant has content. It warns when an assistant has
no `_meta.cca_bound` or a CCA field sits in no group.

## Steps

1. **Re-sync versions first.** The script reads `_meta.gc_version` from each
   design artifact. If anything was published since the last sync, sync the
   artifact (or re-run the step that published) before building.
2. **Scaffold** the content file:

   ```bash
   node SKILL_DIR/build-overview.js --navigator LIFECYCLE_DIR/<slug> --scaffold
   ```

   It pre-fills assistant titles, taglines and tool lines from the design
   artifacts, field labels from the schema, and next steps from open
   `manualSteps`, and marks everything else `TODO`.
3. **Write the narrative** from the sources, not from memory:
   - assistant steps and limits from each AVA's role, instructions and tools;
   - handoff conditions from its Escalation instruction;
   - safety from the Guardrails event message and custom guardrails, plus the
     CRISIS instruction and emergency numbers only where the run's `safety`
     decision says caller safety is in question;
   - knowledge from the knowledge base import reports;
   - testing from the interrogator findings, empathy results
     (`modes.tune.empathy`) and the demo journeys.

   Strings take `**bold**` and four tokens filled at build time: `{intents}`,
   `{fields}`, `{queue}` and `{tts}`. Prefer a token to a typed number.
4. **Build** and fix whatever it refuses:

   ```bash
   node SKILL_DIR/build-overview.js --navigator LIFECYCLE_DIR/<slug>
   ```

   Output goes to `content.out` (relative to the workspace), else
   `overview/overview.html`. Put it in the session folder when there is one.
5. **Look at it** at desktop and phone widths (screenshots, not the HTML
   source), then record the path in `compass.json` `modes.demo.overview` or
   `modes.overview`.

## Honesty rules

The same rules as the demo, because this document travels further:

- **Label mock data.** Set `mockData: true` while any Data Action is a mock; the
  stats and testing sections say so.
- **Routing accuracy is simulated.** The script always prints the caveat under
  the interrogation metrics; do not remove it from the narrative either.
- **Report counts, not rounded ratios.** "659 of 660" is checkable; a stored
  0.9985 rounds up to 99.9%. Store `correct` and `routedCorrect` in
  `modes.interrogate`.
- **Knowledge not reviewed by the customer says so.**
- **Never show a TestReady version as production.** Versions come from the
  design artifacts; check their `gc_status`.
- The footer always carries "Genesys does not provide legal or compliance
  advice."; the script appends it if the content leaves it out.

## Closing out

Give the user the file path and a one-paragraph summary of what it covers.
Mention anything stated as a caveat in the document (mock data, simulated
routing, unreviewed knowledge), so nobody is surprised by it in front of the
customer.
