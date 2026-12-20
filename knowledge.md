# Knowledge

Read this whenever the run needs knowledge: a knowledge assistant for intents
with no destination ([intent-sources.md](intent-sources.md)), a knowledge tool on
a routed AVA ([routed-avas.md](routed-avas.md)), the Navigator's knowledge
fallback on Max No Matches ([design-build.md](design-build.md)), or a gap found
in [tune.md](tune.md).

The order never changes: check the org, offer reuse, ask where content comes
from, then build. The user makes each choice; autopilot takes the recommended
option and records it in `decisions`.

## 1. Check the org first, every time

```
node knowledge-inventory.js --match "<brand>,<topic>,<topic>" --navigator <navigator dir> [--usage]
```

It lists the org's Knowledge Workbench V2 knowledge bases, Knowledge Fabric
sources and knowledge settings, ranked against the words given, with article
counts, language, last change and what already uses each one. `--usage` reads
every AVA's latest published version to fill in "used by"; it is slow on a large
org, so use it when a candidate looks right and you need to know who else
depends on it. The inventory lands in `<navigator dir>/knowledge/inventory.json`.

Do this even when the user arrives with documents. Two knowledge bases holding
the same answers split them, and an assistant then answers from whichever one
it searched.

The inventory also counts Knowledge Fabric sources. One org refused an
eleventh source, so when the count is at nine or ten, say so before planning a
new source.

## 2. Offer the choice

Show the candidates (name, kind, size, language, last changed, used by) and ask,
recommended first:

1. **Use an existing one as it is**, when it already covers the intents. Name
   the topics it covers and any it misses.
2. **Add to an existing one**, when it is the right home but has gaps.
3. **Create a new one**, when nothing fits or the existing ones belong to
   someone else.

When nothing matched, say so plainly and go to creating one. When a candidate is
used by other assistants, say who before offering to add to it: they will start
answering from the new articles too.

## 3. Choose the store

When creating, or when the user wants a different kind of store, ask which one:

| | Knowledge Workbench V2 knowledge base | Knowledge Fabric source and setting |
| --- | --- | --- |
| Built with | `axl-kb-v2-import` | `ava-knowledge` |
| Content | Curated articles, one question per article | Uploaded documents searched as they are |
| AVA tool | Knowledge base tool | Knowledge setting tool |
| Navigator knowledge fallback | Yes, it searches only this kind | No |
| Agent Copilot | Yes | Through the setting |
| Limits | None seen | One org stopped at ten sources |

Recommend a knowledge base when the Navigator fallback is wanted or the content
is question and answer; recommend a Knowledge Fabric source when the content is
long documents the user wants searched as they are. Don't decide silently.

## 4. Ask where the content comes from

Ask, and record the answer as `contentFrom`:

- **Their documents** (`documents`). Ask for the files or a folder. Write only
  what the documents say; never invent a policy, fee, hour or phone number.
- **The company website** (`website`). Ask for the address. Research public
  pages only, keep each page's address as the article's source, and check every
  phone number and opening time against the page it came from.
- **Both** (`documents-and-website`). The documents win when they disagree; list
  each disagreement for the user rather than resolving it quietly.
- **Nothing new** (`existing`), when step 2 chose an existing store as it is.

Knowledge written from website research has not been reviewed by the customer.
The overview says so ([overview.md](overview.md)).

## 5. Adding to an existing store

- Read the existing article titles first and write only the topics that are
  missing.
- Never delete or overwrite an existing article. Changing one needs the user's
  approval for that article, by title.
- For a Knowledge Fabric source, add documents and sync; never remove one.
- Report the counts before and after, and who else uses the store.

## 6. Creating a new store

- Knowledge base: `axl-kb-v2-import`, named "<Brand> <Topic> Knowledge". Publish
  it; an unpublished knowledge base returns nothing to a search.
- Knowledge Fabric: `ava-knowledge` (source, documents, then the setting).
- Mark it `createdByRun` so teardown can offer to remove it.

## 7. Wire it in

- **A routed AVA's knowledge tool:** through `ava-design`, with the overlap rules
  in [routed-avas.md](routed-avas.md#knowledge-assistants-built-inside-the-run).
- **The Navigator's knowledge fallback** (Max No Matches searches the knowledge
  base with the caller's last words and reads back a confident answer):

  ```
  node kb-fallback.js --kb <id|name> --queries "real question|another" [--name "<Brand> - Knowledge Search"]
  ```

  The dry run reuses an action of that name or previews what the knowledge base
  would answer at confidence 0.7. `--apply --integration <id>` creates, tests
  and publishes the data action, and writes the flattened contract for the
  `kbFallback` op of `navigator-flow.js` ([design-build.md](design-build.md#change-a-published-navigator)).
  To point an existing fallback at another knowledge base, use the `kbSwap` op.
- **Test it:** the knowledge-routing readiness check for each AVA, and two or
  three real caller questions through `kb-fallback.js --queries`. A question
  scoring under 0.7 plays the no-answer line; that is a gap for
  `ava-knowledge-gaps`, not a reason to lower the threshold.

## 8. Record it

Add one entry per store to `knowledge` in `compass.json`
([run-state.md](run-state.md)):

```json
{"id": "...", "name": "Acme Billing Knowledge", "kind": "knowledgeBase", "articles": 31,
 "reused": true, "addedByRun": 6, "contentFrom": "website", "usedBy": ["Acme Billing Assistant", "Navigator fallback"]}
```

`kind` is `knowledgeBase`, `knowledgeSource` or `knowledgeSetting`. Use
`createdByRun: true` for a new store, `reused: true` for an existing one, and
`addedByRun` for the number of articles or documents this run added to it.
