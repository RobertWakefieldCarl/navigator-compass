---
name: navigator-compass
description: Runs the whole lifecycle of a Genesys Cloud Navigator front door, from discovering what an org routes today to a built, interrogated, tuned, monitored and demoed intent router, resumable after any step.
---

## Purpose

A Navigator is one intent-routed front door: an Agentic Ask for Intent bot flow plus the inbound
call flow that calls it, with each intent routed to an AVA, a Guide or a bot flow.
**navigator-compass** is the single entry point for standing one up and keeping it healthy. It
orchestrates the sibling skills that already do drafting, interrogation, tuning and demos, and
owns the parts that had no home before: discovery, intent sourcing, slot design, knowledge choice,
escalation, changes to a published Navigator, audit and monitoring of a live one, teardown, and
one run-state file that lets a user stop after any mode and resume later.

## When to use

- "Stand up a Navigator", "build a front door / intent router for these AVAs".
- "Which flows and assets should the Navigator route to?"
- "Source intents from our existing bot flow / this RFP / the company website."
- "Audit our live Navigator", "callers hear the greeting twice", "the AVA re-asks what I said".
- "Fix the wiring / repin the assistants / add a knowledge fallback on our live Navigator."
- "What are callers actually saying to the Navigator?"
- "Demo the Navigator end to end" or "write up everything the Navigator and its assistants do".
- "Clean up everything this POV created."

## What you get

- A routing and knowledge inventory and a destination shortlist from the org (`discover`).
- An approved intent list and a previewed, built Navigator: bot flow, inbound call flow, intent
  category and ids, with an audit of the new flows (`intents`, `design`, `build`).
- An escalation decision and, when chosen, wrapper bot flows with a queue, wrap-up codes and
  After Contact summaries.
- Knowledge reused, extended or created from your documents or the company website, after
  checking what the org already has.
- A CCA schema spec, Start Context bindings on every routed AVA, and an Architect build sheet for
  the slot disambiguation that cannot be automated (`slots`).
- A blind intent-accuracy report with triaged misses and recommended description edits, run on
  the draft before build (`interrogate`).
- Gated changes to the published Navigator (greeting, reprompts, wiring, caller words, repins,
  routes, knowledge fallback) with a diff and a rollback file.
- Empathy, comfort-statement and voice passes plus readiness checks on every routed AVA
  (`tune`). Emergency and crisis numbers such as 911 and 988 are used only where a caller's health
  or safety can be in question: healthcare, utilities and similar businesses.
- A symptom-to-fix audit of a live Navigator (`diagnose`) and a report of what real calls did
  (`monitor`).
- A demo page, call video, digital replay video, transcript, bundle and mock data sheet (`demo`),
  and one self-contained HTML overview of the deployed design (`overview`).
- A dry-run teardown plan of everything the run created, and the deletions once approved
  (`teardown`).

## Prerequisites

- **user-ava-harness** MCP connected to the target org, with Genesys Cloud OAuth client
  credentials and `AVA_HABITAT`. The client's role needs read access to flows, AVAs, Guides,
  queues, knowledge and analytics, and create and publish rights on Architect flows and AVA
  versions for build and tune.
- Node.js 22+ for the bundled scripts.
- At least one published routing destination: an AVA with a ProductionReady version, a published
  Guide, or a published voice bot flow.
- Python 3.9+ for `interrogate`; Playwright, ffmpeg and a speech-engine key for `demo`.
- **ava-navigator** installed, plus the sibling skills for the modes you plan to run.

## Notes

- Several steps stay manual and the skill says so up front: attaching a phone number, building
  post-intent slot disambiguation in Architect, and Navigator edits beyond the supported
  configuration changes (Navigator bot flows do not export to YAML).
- Interrogation simulates the intent classifier with isolated sub-agents; confirm with live calls
  and monitoring.
- A CCA schema can never be deleted and flow outcomes have no delete endpoint, so the skill
  creates them only on explicit approval, and teardown names them.
- Demos are composed: the routed assistant's conversation is really recorded, but the routing
  step is framing, because no tool records a call through a Navigator bot flow.

## Related skills

**ava-navigator**, **ava-navigator-interrogator**, **ava-poc-demo**, **gc-routing-optimization**,
**gc-callflow-test**, **ava-bot-flow-builder**, **ava-knowledge**, **axl-kb-v2-import**,
**aux-ava-empathy-battery**, **ava-comfort-tuning**, **ava-voice-humanizer**,
**ava-knowledge-gaps**, **ava-critique**, **ava-evaluate**
