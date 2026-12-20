#!/usr/bin/env node
'use strict';

// The data action behind a Navigator's knowledge fallback: Max No Matches searches a Knowledge
// Workbench V2 knowledge base with the caller's last words and reads a confident answer back.
// This script finds or creates that action, tests it against the knowledge base, publishes it,
// and writes the flattened contract that navigator-flow.js's kbFallback op needs.
//
//   node kb-fallback.js --kb <id|name> [--name "<Brand> - Knowledge Search"] [--category "<category>"]
//                       [--queries "question one|question two"] [--min-confidence 0.7]
//                       [--integration <data actions integration id>] [--apply] [--out <dir>] [--navigator <dir>]
//
// Dry run: resolves the knowledge base, looks for the action by name and, when it exists, tests it.
// --apply creates the action as a draft, tests the draft, then publishes it. A published action's
// contract cannot change, so a different threshold means a new action under a new name.
// speakText is the highlighted answer, or the first paragraph when the highlight is shorter than a
// sentence, and is empty unless the best match reaches --min-confidence, so the flow only needs an
// emptiness check.

const path = require('path');
const { describeError, isUuid, makeClient, pageAll, parseArgs, writeJson } = require('./gc.js');
const state = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
const MIN_CONFIDENCE = Number(args['min-confidence'] || 0.7);
// A highlight shorter than a sentence makes no sense read aloud on its own. The mapped values are
// JSON text, so the length includes the two quotes.
const MIN_ANSWER_CHARS = 80;
const outDir = path.resolve(args.out && args.out !== true ? args.out : args.navigator && args.navigator !== true ? path.join(args.navigator, 'knowledge') : 'knowledge-fallback');
const SCHEMA = ['http:', '', 'json-schema.org', 'draft-04', 'schema#'].join('/');

function definition(name, category, integrationId) {
  return {
    name,
    category,
    integrationId,
    secure: false,
    contract: {
      input: {
        inputSchema: {
          $schema: SCHEMA, title: 'Knowledge search request', description: "Searches a Knowledge Workbench V2 knowledge base with the caller's last utterance.", type: 'object',
          required: ['query', 'knowledgeBaseId'],
          properties: { query: { type: 'string', description: 'What the caller said, usually Session.LastCollectionUtterance.' }, knowledgeBaseId: { type: 'string', description: 'Knowledge base to search.' } },
          additionalProperties: true,
        },
      },
      output: {
        successSchema: {
          $schema: SCHEMA, title: 'Knowledge search result', type: 'object',
          properties: {
            title: { type: 'string', description: 'Title of the best-matching article, empty when nothing matched.' },
            answer: { type: 'string', description: 'Highlighted answer sentence from the best match, empty when the search highlighted none.' },
            summary: { type: 'string', description: 'First paragraph of the best match, used when there is no highlighted answer.' },
            confidence: { type: 'number', description: 'Search confidence of the best match, 0 when nothing matched.' },
            searchId: { type: 'string', description: 'Knowledge search id, for feedback and analytics.' },
            speakText: { type: 'string', description: `What to read to the caller: the answer, or the first paragraph when there is no highlighted answer. Empty unless confidence is at least ${MIN_CONFIDENCE}.` },
          },
          additionalProperties: true,
        },
      },
    },
    config: {
      request: {
        requestUrlTemplate: '/api/v2/knowledge/knowledgebases/${input.knowledgeBaseId}/documents/search',
        requestType: 'POST',
        headers: { 'Content-Type': 'application/json' },
        requestTemplate: '{"query": "$esc.jsonString(${input.query})", "pageSize": 1, "includeDraftDocuments": false, "answerHighlightTopResults": 1}',
      },
      response: {
        translationMap: {
          title: '$.results[0].document.title',
          answer: '$.results[0].document.answer',
          summary: '$.results[0].document.variations[0].body.blocks[0].paragraph.blocks[0].text.text',
          confidence: '$.results[0].confidence',
          searchId: '$.searchId',
        },
        translationMapDefaults: { title: '""', answer: '""', summary: '""', confidence: '0', searchId: '""' },
        successTemplate: [
          '#set($c = $math.toNumber(${confidence}))',
          `#if($c && $c >= ${MIN_CONFIDENCE})`,
          `#if($answer.length() >= ${MIN_ANSWER_CHARS + 2})#set($s = \${answer})#else#set($s = \${summary})#end`,
          "#else#set($s = '\"\"')#end",
          '{"title": ${title}, "answer": ${answer}, "summary": ${summary}, "confidence": ${confidence}, "searchId": ${searchId}, "speakText": ${s}}',
        ].join(''),
      },
    },
  };
}

async function resolveKb(client) {
  if (!args.kb || args.kb === true) throw new Error('--kb <knowledge base id or name> is required (knowledge-inventory.js lists them)');
  if (isUuid(args.kb)) return (await client.request('GET', `/api/v2/knowledge/knowledgebases/${args.kb}`)).body;
  const all = await pageAll(client, '/api/v2/knowledge/knowledgebases', {}, { pageSize: 100 });
  const hit = all.filter((b) => b.name === args.kb);
  if (hit.length !== 1) throw new Error(`knowledge base "${args.kb}" matches ${hit.length}; pass its id`);
  return hit[0];
}

async function integrations(client) {
  const all = await pageAll(client, '/api/v2/integrations', {}, { pageSize: 100 });
  return all.filter((i) => i.integrationType && i.integrationType.id === 'purecloud-data-actions' && i.intendedState === 'ENABLED');
}

function pickIntegration(pool) {
  if (args.integration && args.integration !== true) {
    if (!pool.some((i) => i.id === args.integration)) throw new Error(`--integration ${args.integration} is not an enabled Genesys Cloud Data Actions integration`);
    return args.integration;
  }
  if (pool.length === 1) return pool[0].id;
  throw new Error(pool.length ? `${pool.length} Genesys Cloud Data Actions integrations are enabled; pass --integration <id>` : 'no enabled Genesys Cloud Data Actions integration exists; create one whose OAuth client can search knowledge');
}

const queryList = () => String(args.queries && args.queries !== true ? args.queries : '').split('|').map((q) => q.trim()).filter(Boolean);

// The same search the action makes, called directly, so a knowledge base can be judged before
// any action exists.
async function preview(client, kbId) {
  for (const query of queryList()) {
    const { body } = await client.request('POST', `/api/v2/knowledge/knowledgebases/${kbId}/documents/search`, { body: { query, pageSize: 1, includeDraftDocuments: false, answerHighlightTopResults: 1 } });
    const top = (body.results || [])[0];
    const c = top ? Number(top.confidence || 0) : 0;
    console.log(`\n"${query}"\n  confidence ${c.toFixed(2)}  ${top ? top.document.title : '(no match)'}\n  ${c >= MIN_CONFIDENCE ? 'would be read back' : 'below the threshold: the no-answer message would play'}`);
  }
}

async function test(client, id, kbId, draft) {
  const queries = queryList();
  if (!queries.length) { console.log('no --queries given; pass two or three real caller questions to see what would be read back'); return; }
  for (const query of queries) {
    const { body: r } = await client.request('POST', `/api/v2/integrations/actions/${id}/${draft ? 'draft/test' : 'test'}`, { body: { query, knowledgeBaseId: kbId } });
    const out = r.finalResult || {};
    console.log(`\n"${query}"\n  success ${r.success}  confidence ${out.confidence}\n  title     ${out.title || ''}\n  speakText ${JSON.stringify(out.speakText || '')}`);
    if (!r.success) console.log(`  ${JSON.stringify(r.operations || r).slice(0, 800)}`);
  }
}

async function writeContract(client, id) {
  const { body } = await client.request('GET', `/api/v2/integrations/actions/${id}`, { query: { expand: 'contract', flatten: true } });
  const file = path.join(outDir, 'knowledge-search.flattened.json');
  writeJson(file, body);
  console.log(`\nflattened contract: ${file}\nnext: navigator-flow.js patch with { "op": "kbFallback", "contract": "<that file>", "knowledgeBaseId": "<kb id>", "closing": "..." }`);
}

(async () => {
  const { client } = makeClient(args);
  const kb = await resolveKb(client);
  console.log(`knowledge base: ${kb.name} ${kb.id} (${kb.articleCount ?? '?'} articles, ${kb.coreLanguage}${kb.published === false ? ', unpublished' : ''})`);
  if (kb.published === false) console.log('note: an unpublished knowledge base returns nothing to the search; publish it first');
  const name = args.name && args.name !== true ? String(args.name) : `${kb.name} - Knowledge Search`;
  const category = args.category && args.category !== true ? String(args.category) : 'Navigator Knowledge';

  const existing = (await pageAll(client, '/api/v2/integrations/actions', { name }, { pageSize: 100 })).filter((a) => a.name === name);
  if (existing.length > 1) throw new Error(`${existing.length} data actions are named "${name}"; pass --name for a unique one`);
  if (existing.length === 1) {
    console.log(`reuse: ${name} ${existing[0].id}`);
    await test(client, existing[0].id, kb.id, false);
    await writeContract(client, existing[0].id);
    return;
  }
  const pool = await integrations(client);
  if (!args.apply) {
    console.log(`no data action named "${name}"; --apply creates it in category "${category}" (speakText needs confidence >= ${MIN_CONFIDENCE}), tests it and publishes it`);
    if (pool.length !== 1 && !(args.integration && args.integration !== true)) {
      console.log(`--apply also needs --integration; enabled Genesys Cloud Data Actions integrations:`);
      for (const i of pool) console.log(`  ${i.name}  ${i.id}`);
    }
    await preview(client, kb.id);
    return;
  }
  const def = definition(name, category, pickIntegration(pool));
  const { body: draft } = await client.request('POST', '/api/v2/integrations/actions/drafts', { body: def, retries: 0 });
  console.log(`draft ${draft.id} version ${draft.version}`);
  await test(client, draft.id, kb.id, true);
  const { body: pub } = await client.request('POST', `/api/v2/integrations/actions/${draft.id}/draft/publish`, { body: { version: draft.version } });
  console.log(`\npublished ${name} ${draft.id} version ${pub.version}`);
  if (args.navigator && args.navigator !== true) {
    state.recordCreated(path.resolve(args.navigator), { type: 'dataAction', id: draft.id, name, by: 'kb-fallback.js' });
    console.log('recorded in compass.json created');
  }
  await writeContract(client, draft.id);
})().catch((e) => {
  console.error(`kb-fallback: ${describeError(e)}`);
  process.exitCode = 1;
});
