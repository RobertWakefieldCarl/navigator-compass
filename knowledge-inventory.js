#!/usr/bin/env node
'use strict';

// What knowledge the org already has, so the user can choose to reuse it, add to it, or create
// something new (knowledge.md). Always run before creating any knowledge base or source.
//
//   node knowledge-inventory.js [--match "acme,billing"] [--usage] [--navigator <dir>] [--out <file>]
//
// Lists Knowledge Workbench V2 knowledge bases, Knowledge Fabric sources and knowledge settings.
// --match ranks them against comma-separated words (brand, topics). --usage reads every AVA's
// latest published version to show which assistants use each one (slow on a large org).
// --navigator also reads the Navigator's Max No Matches knowledge lookup and writes the inventory
// to <dir>/knowledge/inventory.json.

const path = require('path');
const { describeError, makeClient, pageAll, parseArgs, writeJson } = require('./gc.js');
const architect = require('./architect.js');
const nav = require('./navigator-config.js');
const compassState = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
// One org refused an eleventh Knowledge Fabric source ("v3.sources.max 10 of 10").
const SOURCE_LIMIT = Number(args['source-limit'] || 10);
const words = String(args.match && args.match !== true ? args.match : '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
const score = (text) => words.reduce((n, w) => n + (String(text || '').toLowerCase().includes(w) ? 1 : 0), 0);
const day = (s) => String(s || '').slice(0, 10);

(async () => {
  const { client } = makeClient(args);
  const [bases, sources, settings] = await Promise.all([
    pageAll(client, '/api/v2/knowledge/knowledgebases', {}, { pageSize: 100 }),
    pageAll(client, '/api/v2/knowledge/sources', {}, { pageSize: 100 }).catch((e) => { console.log(`knowledge sources: ${describeError(e)}`); return []; }),
    pageAll(client, '/api/v2/knowledge/settings', {}, { pageSize: 100 }).catch((e) => { console.log(`knowledge settings: ${describeError(e)}`); return []; }),
  ]);

  const usedBy = new Map();
  const use = (id, who) => { if (!usedBy.has(id)) usedBy.set(id, new Set()); usedBy.get(id).add(who); };
  if (args.usage) {
    const avas = await pageAll(client, '/api/v2/agentic/virtualagents', {}, { pageSize: 100 });
    for (const a of avas) {
      const ref = a.latestPublishedVersion || a.latestProductionReadyVersion;
      if (!ref) continue;
      try {
        const { body } = await client.request('GET', `/api/v2/agentic/virtualagents/${a.id}/versions/${ref.version}`);
        for (const t of (body.definition && body.definition.tools) || []) if (/^Knowledge/.test(t.type) && t.target && t.target.id) use(t.target.id, a.name);
      } catch { /* an unreadable version is skipped */ }
    }
  }
  let compass = null;
  if (args.navigator && args.navigator !== true) {
    compass = compassState.load(path.resolve(args.navigator)).compass;
    const id = compass.flowIds && compass.flowIds.botFlowId;
    if (id) {
      try {
        const { config } = await architect.publishedConfig(client, id);
        const kb = nav.summarize(config).kbFallback;
        if (kb && kb.knowledgeBaseId) use(kb.knowledgeBaseId, `${config.name} (Max No Matches lookup)`);
      } catch (e) { console.log(`Navigator: ${describeError(e)}`); }
    }
  }

  const rows = [
    ...bases.map((b) => ({ kind: 'knowledgeBase', id: b.id, name: b.name, language: b.coreLanguage, size: `${b.articleCount ?? 0} articles${b.faqCount ? `, ${b.faqCount} FAQs` : ''}`, articles: b.articleCount ?? 0, published: !!b.published, contentSearch: !!b.contentSearchEnabled, modified: day(b.dateDocumentLastModified || b.dateModified), score: score(`${b.name} ${b.description || ''}`) })),
    ...settings.map((s) => ({ kind: 'knowledgeSetting', id: s.id, name: s.name, language: (s.generationSetting && s.generationSetting.generationLanguage) || '', size: `${(s.sources || []).length} source${(s.sources || []).length === 1 ? '' : 's'}`, sources: (s.sources || []).map((x) => x.id), answerGeneration: !!(s.generationSetting && s.generationSetting.answerGeneration), modified: day(s.dateModified), score: score(s.name) })),
    ...sources.map((s) => ({ kind: 'knowledgeSource', id: s.id, name: s.name, language: '', size: `${s.type || ''} ${s.status || ''}`.trim(), type: s.type, status: s.status, modified: day(s.dateModified), score: score(s.name) })),
  ].map((r) => ({ ...r, usedBy: [...(usedBy.get(r.id) || [])] }));
  for (const st of rows.filter((r) => r.kind === 'knowledgeSetting')) for (const id of st.sources) { const src = rows.find((r) => r.id === id); if (src) src.usedBy.push(`setting: ${st.name}`); }

  rows.sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  const matched = words.length ? rows.filter((r) => r.score > 0) : rows;
  console.log(`${bases.length} knowledge bases (Workbench V2), ${settings.length} knowledge settings, ${sources.length} Knowledge Fabric sources`);
  if (sources.length >= SOURCE_LIMIT - 1) console.log(`note: ${sources.length} Knowledge Fabric sources exist; one org refused source number ${SOURCE_LIMIT + 1}. Prefer adding to an existing source or a Workbench V2 knowledge base.`);
  if (words.length) console.log(`\nmatching "${words.join(', ')}": ${matched.length}`);
  const show = words.length ? matched : rows.slice(0, 40);
  for (const r of show) {
    console.log(`  ${r.kind.padEnd(16)} ${r.name}  (${r.size}${r.language ? `, ${r.language}` : ''}${r.modified ? `, changed ${r.modified}` : ''}${r.kind === 'knowledgeBase' && !r.published ? ', unpublished' : ''})  ${r.id}`);
    if (r.usedBy.length) console.log(`  ${''.padEnd(16)} used by: ${r.usedBy.join('; ')}`);
  }
  if (!words.length && rows.length > show.length) console.log(`  ... ${rows.length - show.length} more; pass --match to narrow`);
  console.log('\nThe Navigator\'s knowledge fallback (kb-fallback.js) searches a Workbench V2 knowledge base; an AVA can use either a knowledge base or a knowledge setting.');

  const report = { at: new Date().toISOString(), match: words, sourceLimitObserved: SOURCE_LIMIT, counts: { knowledgeBases: bases.length, knowledgeSettings: settings.length, knowledgeSources: sources.length }, usageScanned: !!args.usage, items: rows };
  let out = args.out && args.out !== true ? path.resolve(args.out) : null;
  if (!out && compass) out = path.join(path.resolve(args.navigator), 'knowledge', 'inventory.json');
  if (out) { writeJson(out, report); console.log(`\ninventory: ${out}`); }
})().catch((e) => {
  console.error(`knowledge-inventory: ${describeError(e)}`);
  process.exitCode = 1;
});
