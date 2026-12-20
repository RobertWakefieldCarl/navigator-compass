# Slots and Disambiguation

Mode `slots`. Decides what the Navigator must know **before** it routes, and
how it finds out. Two halves:

- **Slot fulfilment** (automatic): a Conversation Custom Attributes schema
  attached to the Navigator, which the Intent Classifier fills from what the
  caller said. This is built by `build_navigator`.
- **Slot disambiguation** (manual): asking the caller when a required slot is
  still empty after intent capture. **This cannot be built by
  `build_navigator`** — see "The honest limitation" below.

Skip this mode entirely when every intent routes on intent alone. Most do. Only
run it when routing genuinely depends on something beyond the intent.

## When a slot is actually needed

A slot is needed when **the same intent routes to different places, or needs
different handling, depending on who is calling or what they are calling
about.** The canonical case is caller role:

> Intent: "Check claim status". Routing depends on whether the caller is the
> **patient**, the **doctor's office**, or the **insurance company** — three
> different destinations, same words.

That is a real slot. These are not:

- Something the destination asset will ask for anyway (a claim number, a date
  of birth). Let the AVA collect it; it does that better, and asking twice is
  the most common complaint about front doors.
- Something that only changes wording, not routing.
- Something derivable from the intent itself. If "pay my bill" and "dispute a
  charge" route differently, those are two intents, not one intent with a slot.

Challenge every proposed slot against this. A front door that interrogates the
caller before connecting them is worse than one that routes on intent alone.

## Part 1: Slot fulfilment with CCA

### Pick or create a schema

A schema **cannot be deleted** once created, not even by an admin. Prefer an
existing one:

```
list_resources(resource_type="cca_schema", fetch_all=true)
```

Create one only when the user **explicitly authorizes it** after seeing the
title, the description and every field. Then:

1. Write a spec and run `build-cca-schema.js --spec <spec.json>` without
   `--create`. It enforces the API's rules: schema and field descriptions at most
   200 characters, a `maximum` on every `number` (the API rejects one without it)
   and `integer`, and no `date` fields (a date attribute cannot bind to an AVA
   input). It also prints the PII and classifier-fill flags below.
2. Show the user the output, including this warning: **phone, email, address and
   income on a CCA are visible to anyone with conversation-detail access, and the
   schema cannot be deleted.**
3. On a separate yes, re-run with `--create`. The script refuses to create a
   second schema with the same title and records the existing one instead.

Write the schema to `cca/` in the Navigator's lifecycle directory and record
`cca.created: true` in `compass.json`.

**Default to a rich schema.** Users routinely ask for the contact and household
facts a destination would otherwise ask for. Checklist by domain:

| Domain | Fields to offer |
| --- | --- |
| Public sector | caller request, program, preferred language, phone, email, mailing address, ZIP, household size, number of children, children needing care, monthly income, current job, employment status, receives assistance (y/n), receives SNAP (y/n), open claim (y/n), veteran (y/n), calling for, case number |
| Healthcare | caller request, calling for (self, dependent, provider office), member or patient name, date of service as text, provider, plan, phone, preferred language |
| Retail | caller request, order number, product, store or channel, phone, email, preferred language |

Always include `caller_request` (500 characters): the caller's reason in their
own words. It is what lets every destination skip "how can I help you?".

Match client-side; there is no server-side lookup. Each item carries
`attributes.fields` (`[{name, type}]`), `attributes.requiredFields` and
`attributes.enabled`.

Reject and ask for another if the schema is not `enabled`. If
`requiredFields` is non-empty, **no field on that schema can be bound to an AVA
property at all** — the whole schema is rejected for binding, not just that
field. Say so before the user invests in a mapping.

Record it as `cca = [{"id": "<schema-id>"}]`. Leave `name`, `version` and
`fields` unset; the live checks fill them.

### Warn about classifier-filled attributes

Do this for **every** schema, binding or not. The risk comes from attaching the
schema, not from any binding.

When the Intent Classifier runs, it writes to **any** CCA attribute it believes
matches what the caller said, judging only from the attribute's name and
description. That is the mechanism that makes slot fulfilment work: "I'm
calling about claim 4471 for my son" can fill both `claimNumber` and
`callerRole` with no question asked.

It is also the risk. Nothing stops a caller from filling an attribute the
author meant a tool to set. "I'm a priority client" can set `isPriority`.
"I already verified last time" can set `isAuthenticated`. Downstream surfaces
read that value as if the author's own logic produced it.

**This matters more here than anywhere else**, because a slot is by definition
an attribute you have decided to act on.

What to do:

1. List the schema's fields and flag every one whose name or type suggests the
   author, a tool or a data action should decide it: status, tier and priority
   flags, `is*`/`has*` booleans, authentication or verification results,
   eligibility, entitlement, risk scores, amounts and limits.
2. Tell the user to read each flagged field's **description** in Admin, since
   the description is what the classifier matches on. `list_resources` returns
   names and types only.
3. Get a decision per flagged field — accept, reword the description to say it
   is only set from what the caller explicitly states, use a different schema,
   or have the owning tool re-set it after intent capture so a classifier-set
   value never survives unchecked.
4. Never proceed past a flagged field with no answer. Repeat the one-line risk
   alongside the preview.

**Recommended default for a schema you create:** write every field description
as caller-stated and unverified ("True only when the caller says…; caller-stated,
unverified"), and give every AVA that binds the schema a confirm-before-use
instruction (`bind-start-context.js` adds it). Flag booleans, amounts,
case numbers and "calling for" fields explicitly; a "calling for" value is never
an authorization.

No check in `preview_navigator` or `build_navigator` catches this. They cannot
see who was meant to set an attribute.

## Part 2: Slot disambiguation

### The honest limitation

`preview_navigator`'s `NavigatorDraft` has **no slot concept**. An intent
carries `name`, `description`, `examplePhrases`, `id` and `asset`, and nothing
else. The generated bot flow goes from the Agentic Ask for Intent straight to
the asset's call action. There is no field that would place a question between
them.

After the build, the Navigator can be changed through its configuration
(`navigator-flow.js`), but only by the ops it knows: the greeting, reprompts,
branch wiring, caller words, AVA pins, routes and the knowledge fallback. A slot
question needs a decision on a CCA value between the intent and its
destination, and no op builds that. Navigator bot flows also **do not export to
YAML**, so there is no export-edit-import route either.

So disambiguation is designed here and **built by hand in Architect**. Say that
plainly, before the user approves the design. Never describe this mode's output
as "configured" or "added"; it is a specification.

### Design each slot

For every intent that needs one, settle:

| Field | Meaning |
| --- | --- |
| `intent` | The intent this gates |
| `attribute` | The CCA attribute holding the value |
| `values` | The closed list of accepted values |
| `question` | What the caller is asked when it is empty |
| `routes` | Which value goes to which asset |
| `fallback` | What happens after the retry limit |

Worked example:

```json
{
  "intent": "Check Claim Status",
  "attribute": "callerRole",
  "values": ["patient", "provider", "payer"],
  "question": "Are you the patient, the doctor's office, or the insurance company?",
  "routes": {
    "patient":  {"kind": "ava",     "name": "Member Claims Assistant"},
    "provider": {"kind": "botflow", "name": "Provider Claims Flow"},
    "payer":    {"kind": "queue",   "name": "Payer Relations"}
  },
  "fallback": {"kind": "queue", "name": "Claims Support"}
}
```

Rules worth holding:

- **Closed value lists only.** Three or four options a caller can say back. An
  open-ended slot belongs to the destination asset, not the front door.
- **Ask once, then fall back.** Two failed attempts is a transfer, not a third
  question.
- **Never ask for a slot the classifier already filled.** The whole point of
  the CCA attachment is that most callers never hear the question. The
  Architect condition must test the attribute for a value first.

### Emit the Architect build sheet

Write `slots/architect-build-sheet.md` in the Navigator's lifecycle directory.
It is the deliverable of this mode. For each slot, give the person doing the
work, in order:

1. **Where**: the intent branch off the Agentic Ask for Intent, named exactly
   as it appears in the flow.
2. **The guard**: a Decision testing whether the CCA attribute already has a
   value. Populated goes straight to routing; empty goes to the question.
3. **The question**: the Ask action, its prompt, its value list, and the
   no-match and no-input limits.
4. **The branches**: which value goes to which Call action, named by the
   asset's exact name.
5. **The fallback**: where the retry limit lands.
6. **What to pass on**: anything the destination should receive, per
   [diagnose.md](diagnose.md).

Add an entry to `manualSteps` in `compass.json` ([run-state.md](run-state.md))
and keep it open until the user confirms the work is done.

### The automatable alternative

If the user would rather not hand-build this, there is one option that *is*
scriptable: a **wrapper bot flow per destination**, built by
`ava-bot-flow-builder`, doing the disambiguation before calling the asset. The
Navigator then routes to wrappers instead of assets. Wrapper flows export and
import normally, so they can be generated and republished.

The cost is a flow layer per destination to maintain, and an extra hop on every
call. Offer it; do not assume it. It also pairs naturally with flow outcomes
and milestones if the user wants containment reporting — but **flow outcomes
cannot be deleted**, so confirm before creating any.

## Binding the schema to the destinations

Attaching the schema to the Navigator fills it; binding it to each AVA's Start
Context is what lets the AVA use it. Bind **before** any production publish,
because Start Context locks once an AVA has a ProductionReady version. Rules,
script and smoke test: [routed-avas.md](routed-avas.md#binding-the-schema-to-start-context).

## Closing out

Report four things: the schema chosen or created and why, the flagged-attribute
decisions, each AVA's `proposedBindings`, and the build sheet path with a plain
statement that it is manual work. Then offer [design-build.md](design-build.md).
