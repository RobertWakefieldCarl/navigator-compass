# Intent Sources

Mode `intents`. Produces the category and its intent list. Four sources; ask
which one, and allow more than one — they combine well, and the best result is
usually an existing intent set corrected against what the assets can actually do.

| Source | Use when | Fidelity |
| --- | --- | --- |
| Assets | The destinations are known and nothing else exists | Inferred |
| Existing bot flow | The org already classifies intent somewhere | Real, proven wording |
| Document | There is a requirements doc, RFP, call-driver analysis or taxonomy | Real, but unvalidated |
| Company website | The brand's own vocabulary matters, or coverage gaps need finding | Inferred, needs pruning |

Whatever the source, every intent ends up in the same shape and goes through
the same approval. Nothing is created until `build`.

## The target shape

```json
{
  "name": "Check Order Status",
  "description": "The caller wants the current status or delivery date of an order they have already placed.",
  "examplePhrases": ["where is my order", "has my order shipped yet"],
  "id": null,
  "asset": {"kind": "ava", "id": "...", "name": "Billing Assistant"}
}
```

Hard constraints, enforced at publish rather than by you:

- `name` at most 80 characters, unique within the category, compared
  case-insensitively.
- `description` **80 to 500 characters**. The intent classifier rejects
  anything shorter at publish. This is the single most common failure; check
  every description's length before previewing.
- `examplePhrases` at least one, and aim for four to eight real caller
  phrasings, not restatements of the name.
- The category `description` has the same 80 to 500 character rule.

## Source 1: From the assets

The default when nothing else exists. Work only from each verified asset's
`name` and `description` as returned by the `ava-navigator-researcher`
sub-agent. Do not fetch fuller definitions to write intents.

For each asset, infer one to three things a caller would say that the asset
should handle. **Merge overlaps across assets** — two assets that could both
handle a similar request get one intent, assigned to the better fit, not two
near-identical intents that will confuse the classifier.

## Source 2: From an existing bot flow

A bot flow that already classifies intent is the highest-quality source
available: the wording has survived real callers.

Read the flow's published configuration:

```
GET /api/v2/flows/{flowId}                                  -> publishedVersion.id
GET /api/v2/flows/{flowId}/versions/{version}/configuration
```

Where the intents live depends on the flow:

- **A Navigator or Customer-Intent-based flow** carries them at
  `intentClassifierData.categories[].intents`, each with `name`,
  `description`, `examplePhrases` and `source`. This is already the target
  shape; carry it across nearly unchanged.
- **A classic NLU bot flow** carries them under `nluMetaData`, with utterances
  rather than example phrases, and usually **no description at all**. You must
  write an 80 to 500 character description for each one; the utterances become
  `examplePhrases`.

Also offer the Customer Intent library directly, which is cleaner when the org
already curates one:

```
list_resources(resource_type="customer_intent_category", name="<name>", include_details=true)
```

`include_details` adds `attributes.intents` as `{id, name, description}`. When
you reuse a library intent, keep its `id` so the build reuses rather than
duplicates it.

Two things to tell the user:

1. **An intent that exists upstream but not in your draft is a warning at
   preview, not an error.** Decide deliberately whether to carry it over.
2. **Reusing an intent by id does not update its library description.** The
   draft's description is used for this Navigator; the library's own wording is
   left alone. A mismatch is expected, not a bug.

## Source 3: From a document

For a requirements document, RFP, call-driver report, IVR menu map or an
existing taxonomy spreadsheet.

1. Read the document the user supplies. Ask for the path; do not guess.
2. Extract **caller goals**, not organisational structure. "Billing" is a
   department; "dispute a charge" is an intent. A document organised by team
   will mislead you into one intent per team, which classifies badly.
3. Keep the document's own vocabulary in `examplePhrases` where it reads like
   something a caller would say, and discard internal jargon.
4. Report what you could not map: goals with no asset to route to, and assets
   with no goal. Both need a decision before `design`.

A document is a claim about what callers want, not evidence. Say so, and prefer
bot-flow wording over document wording when the two disagree.

## Source 4: From the company website

Use when the brand's own vocabulary matters, or to find coverage gaps the other
sources missed.

The `ava-navigator-researcher` sub-agent **cannot do this** — it is scoped to
resolving asset hints and explicitly refuses free-text research. Do the web
research in the main conversation with `WebSearch` / `WebFetch`, or delegate it
to a `generalPurpose` sub-agent.

Ask for the company's website before searching; do not infer the domain from
the org name.

What to read, in priority order: the support or help centre index, contact and
"how do I" pages, product and plan names, and the FAQ. Those pages are written
in the vocabulary the company has already taught its customers, which is the
vocabulary callers will use.

What to take:

- **Product, plan and service names** the caller would say out loud. These
  belong in `examplePhrases` and sharpen classification more than anything else.
- **Self-service tasks** offered on the site. A task the website handles is a
  task callers phone about when it fails.
- **Coverage gaps**: a prominent customer task with no asset behind it. Report
  it; do not invent an intent with `asset: null` to paper over it unless the
  user asks for one.

What to ignore: investor relations, careers, press, and anything describing the
company to itself rather than to a customer.

Never present website-derived intents as validated. They are the weakest source
and need the most pruning.

### The broaden pass

Users often reject an intent list built only from the org's assets: a front door
covers every reason people call, not only the reasons an assistant already
handles. When the asset list is short, offer a broaden pass:

1. Ask for a **target intent count** (20 to 30 is typical for a public-sector
   front door).
2. Crawl the site's service menus and help pages.
3. Read **two or three peer organizations** that do the same job (for a state
   workforce agency: other states' equivalents) and list the call reasons they
   publish.
4. Report which peer-sourced reasons the customer also offers, and propose only
   those. A reason the customer does not offer is not an intent.

### JavaScript-heavy sites

Many government and enterprise sites return 503 or an empty shell to `WebFetch`.
Fall back to Playwright and read `textContent`, not `innerText`, so collapsed FAQ
answers are captured. Strip navigation text with a menu-line filter (short lines
that repeat on every page) before extracting tasks.

### Phone numbers in spoken text

Any phone number a speak-only intent or fallback will say must be verified
against the source page, with the URL next to the number in the proposal. A number
doubted mid-run costs a second research pass when the source was not recorded.

## Assigning assets and closing out

Each intent carries its own `asset` inline, or `null` to speak itself and exit.
Show the mapping as a table — intent to asset, or "none" — and hold two rules:

- **Every asset must have at least one intent**, or it is unreachable. Nothing
  server-side checks this; it is yours to hold.
- **An intent may have no asset.** The Navigator then speaks the intent and
  category and exits. Allowed, but warn that it does nothing useful yet.
- **Split by destination, not by topic.** The Navigator has no slot to branch on
  after classification, so one topic that two assistants handle must be two
  intents (an appeal about benefits and an appeal about unemployment).

### Intents with no destination

When several proposed intents have no asset, offer three options, recommended
first:

1. **Broaden one knowledge assistant** to cover them: a single catch-all built on
   a knowledge base (see [routed-avas.md](routed-avas.md)).
2. **Build a new knowledge assistant** per cluster.
3. **Leave them speak-only.**

Options 1 and 2 need knowledge. Before proposing either, check what the org
already has and let the user choose to reuse it, add to it or create new, and
where new content comes from (their documents, the company website, or both):
[knowledge.md](knowledge.md).

The speak-only `intentFallbackTemplate` is **global**: it must keep both
`{intent}` and `{category}`, and it plays for every unlinked intent. When only one
intent is unlinked, the template can carry that intent's phone number, but warn
that any intent unlinked later will say the same number.

Loop until the user explicitly approves the list. Edits are patched directly;
only adding or removing an *asset* needs the researcher again, and then only
for that asset.

Record the source and count in `compass.json` ([run-state.md](run-state.md)),
then offer [slots.md](slots.md).
