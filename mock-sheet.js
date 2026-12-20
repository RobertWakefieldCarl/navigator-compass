#!/usr/bin/env node
'use strict';

// A presenter's crib sheet for a Navigator demo or test call: for each intent, the assistant it
// reaches and, for every data action that assistant can call, the inputs the mocks recognise and
// what each returns, plus the unmatched default and any error case. Saying a value the mocks don't
// know gets the default answer on a live demo; this sheet is how the presenter avoids that.
//
//   node mock-sheet.js --navigator <dir> [--flow <id|name>] [--lifecycle <.ava-lifecycle dir>] [--out <file.html>]
//
// Reads the published Navigator, each wrapper flow's Call AVA action, and each AVA's latest
// published version; mocks come from <lifecycle>/data_actions/<action id>.json. Read-only.
// Writes mock-sheet.html and mock-sheet.json (default <navigator dir>/demo/).

const fs = require('fs');
const path = require('path');
const { describeError, makeClient, parseArgs, readJson, writeJson } = require('./gc.js');
const architect = require('./architect.js');
const nav = require('./navigator-config.js');
const compassState = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));

function findAva(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.__type === 'CallAgenticVirtualAgentAction' && node.agenticVirtualAgentId) return { id: node.agenticVirtualAgentId, name: node.agenticVirtualAgentName, version: node.agenticVirtualAgentVersion };
  for (const v of Object.values(node)) {
    const hit = findAva(v);
    if (hit) return hit;
  }
  return null;
}

function lifecycleDir(navDir) {
  if (args.lifecycle && args.lifecycle !== true) return path.resolve(args.lifecycle);
  for (let d = navDir; d && path.dirname(d) !== d; d = path.dirname(d)) {
    if (path.basename(d) === '.ava-lifecycle') return d;
    if (fs.existsSync(path.join(d, '.ava-lifecycle'))) return path.join(d, '.ava-lifecycle');
  }
  return null;
}

function mocksFor(lifecycle, actionId) {
  const file = lifecycle && path.join(lifecycle, 'data_actions', `${actionId}.json`);
  if (!file || !fs.existsSync(file)) return null;
  const local = readJson(file);
  let cases = [];
  let fallback = null;
  try {
    const m = JSON.parse(local.mocks_json || 'null');
    if (m) { cases = m.cases || []; fallback = m.default || null; }
  } catch { /* fall back to mock_responses */ }
  if (!cases.length) cases = local.mock_responses || [];
  return { file, cases, fallback };
}

const scalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
function brief(obj, max = 7) {
  if (!obj || typeof obj !== 'object') return String(obj);
  return Object.entries(obj).slice(0, max).map(([k, v]) => `${k}: ${scalar(v) ? (v === '' ? '""' : v) : Array.isArray(v) ? `[${v.length} item${v.length === 1 ? '' : 's'}]` : '{…}'}`).join(' · ') + (Object.keys(obj).length > max ? ' · …' : '');
}
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function html(sheet) {
  const assistant = (id) => {
    const a = sheet.avas[id];
    const js = sheet.journeys.filter((j) => j.avaId === id);
    const via = [...new Set(js.map((j) => j.flowName).filter(Boolean))];
    const head = `<h2>${esc(a ? a.name : js[0].avaName)} ${a && a.version ? `<span>v${esc(a.version)}</span>` : ''}</h2><p class="route">Intents: ${js.map((j) => esc(j.intent)).join(', ')}${via.length ? `<br>Through ${via.map(esc).join(', ')}` : '<br>Called directly by the Navigator'}</p>`;
    if (!a) return `<section>${head}<p class="warn">Assistant not readable.</p></section>`;
    const ctx = a.startContext.length ? `<p class="ctx">Start context: ${a.startContext.map(esc).join(', ')}</p>` : '';
    const tools = a.tools.map((t) => {
      if (t.type !== 'DataAction') return `<div class="tool"><h3>${esc(t.name)} <span>${esc(t.type)}${t.target ? `: ${esc(t.target)}` : ''}</span></h3></div>`;
      if (!t.mocks) return `<div class="tool"><h3>${esc(t.name)} <span>data action</span></h3><p class="desc">${esc(t.description)}</p><p class="warn">No local mock file for ${esc(t.actionId)}${t.category ? ` (category ${esc(t.category)})` : ''}, so what it returns is unknown here.${t.inputs && t.inputs.length ? ` It asks for: ${t.inputs.map(esc).join(', ')}.` : ''}</p></div>`;
      const rows = t.mocks.cases.map((c) => `<tr><td>${esc(brief(c.input))}</td><td${c.error ? ' class="err"' : ''}>${esc(c.error ? `error: ${c.error.message || c.error.code || 'mock error'}` : brief(c.response))}</td></tr>`).join('');
      const fb = t.mocks.fallback ? `<tr class="fb"><td>anything else</td><td>${esc(t.mocks.fallback.error ? `error: ${t.mocks.fallback.error.message || 'mock error'}` : brief(t.mocks.fallback.response))}</td></tr>` : '<tr class="fb"><td>anything else</td><td>a random case above (no default mock)</td></tr>';
      return `<div class="tool"><h3>${esc(t.name)} <span>data action</span></h3><p class="desc">${esc(t.description)}</p><table><tr><th>Say or give</th><th>It returns</th></tr>${rows}${fb}</table></div>`;
    }).join('');
    return `<section>${head}${ctx}${tools || '<p class="desc">No tools.</p>'}</section>`;
  };
  const others = sheet.journeys.filter((j) => !j.avaId);
  const rest = others.length ? `<section><h2>Intents without an assistant</h2><table>${others.map((j) => `<tr><td>${esc(j.intent)}</td><td>${esc(j.note || j.via)}</td></tr>`).join('')}</table></section>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(sheet.navigator)} - mock data sheet</title><style>
body{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;margin:24px auto;max-width:1100px;color:#152238;padding:0 16px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:0 0 2px;color:#0b3d91}h2 span,h3 span{font-weight:400;color:#667}h3{font-size:14px;margin:10px 0 4px}
.meta,.route,.ctx,.desc{color:#445;margin:2px 0}.warn{color:#9a3412}section{border:1px solid #d7deea;border-radius:8px;padding:12px 16px;margin:14px 0;break-inside:avoid}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #e2e8f0;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f1f5fb}tr.fb td{color:#667;font-style:italic}td.err{color:#9a3412}
@media print{body{margin:0}section{page-break-inside:avoid}}</style></head><body>
<h1>${esc(sheet.navigator)}: mock data sheet</h1><p class="meta">Data Action responses on this sheet are mock data. Read ${esc(sheet.at.slice(0, 10))} from the published Navigator v${esc(sheet.navigatorVersion)} and each assistant's latest published version. A value not listed gets the "anything else" answer.</p>
${Object.keys(sheet.avas).map(assistant).join('\n')}
${rest}
</body></html>
`;
}

(async () => {
  const { client } = makeClient(args);
  const navDir = args.navigator && args.navigator !== true ? path.resolve(args.navigator) : null;
  let flowRef = args.flow && args.flow !== true ? args.flow : null;
  if (!flowRef && navDir) flowRef = (compassState.load(navDir).compass.flowIds || {}).botFlowId;
  if (!flowRef) throw new Error('pass --navigator <dir> (with flowIds.botFlowId) or --flow <id|name>');
  const flow = await architect.resolveFlow(client, flowRef, 'bot');
  const { version, config } = await architect.publishedConfig(client, flow.id);
  const s = nav.summarize(config);
  const lifecycle = navDir ? lifecycleDir(navDir) : (args.lifecycle && args.lifecycle !== true ? path.resolve(args.lifecycle) : null);
  if (!lifecycle) console.log('no .ava-lifecycle folder found; pass --lifecycle to read mock files');

  const wrapperAva = new Map();
  const journeys = [];
  for (const r of s.routes) {
    let flowId = r.type === 'botflow' ? r.flowId : null;
    let flowName = r.type === 'botflow' ? r.flowName : null;
    if (r.type === 'speak' && r.thenFlow) {
      const bf = s.botFlows.find((b) => b.name === r.thenFlow);
      if (bf) { flowId = bf.id; flowName = bf.name; }
    }
    if (r.type === 'ava') { journeys.push({ intent: r.intent, via: 'direct', avaId: r.avaId, avaName: r.avaName }); continue; }
    if (flowId) {
      if (!wrapperAva.has(flowId)) {
        try { wrapperAva.set(flowId, findAva((await architect.publishedConfig(client, flowId)).config)); } catch (e) { console.log(`${flowName}: ${describeError(e)}`); wrapperAva.set(flowId, null); }
      }
      const ava = wrapperAva.get(flowId);
      journeys.push(ava ? { intent: r.intent, via: 'wrapper', flowId, flowName, avaId: ava.id, avaName: ava.name } : { intent: r.intent, via: 'botflow', flowId, flowName, note: `${flowName} (no AVA call found in its published version)` });
      continue;
    }
    journeys.push({ intent: r.intent, via: r.type, note: r.type === 'speak' ? `speaks and exits: "${r.text}"` : r.type === 'unwired' ? 'not wired' : r.type });
  }

  const avas = {};
  for (const id of [...new Set(journeys.map((j) => j.avaId).filter(Boolean))]) {
    try {
      const { body: agent } = await client.request('GET', `/api/v2/agentic/virtualagents/${id}`);
      const ref = agent.latestPublishedVersion || agent.latestProductionReadyVersion;
      const def = ref ? ((await client.request('GET', `/api/v2/agentic/virtualagents/${id}/versions/${ref.version}`)).body.definition || {}) : {};
      const startContext = (def.types || []).flatMap((t) => (t.properties || []).map((p) => p.name)).filter(Boolean);
      const tools = (def.tools || []).map((t) => {
        const base = { name: t.name || (t.target && t.target.name) || t.type, type: t.type, description: t.description || '', target: t.target && t.target.name };
        if (t.type !== 'DataAction') return base;
        const mocks = mocksFor(lifecycle, t.target.id);
        return { ...base, actionId: t.target.id, mocks: mocks && { file: path.basename(mocks.file), cases: mocks.cases, fallback: mocks.fallback } };
      });
      for (const t of tools.filter((x) => x.type === 'DataAction' && !x.mocks)) {
        try {
          const { body } = await client.request('GET', `/api/v2/integrations/actions/${t.actionId}`, { query: { expand: 'contract', flatten: true } });
          const input = (body.contract && body.contract.input) || {};
          const schema = input.inputSchema || (input.inputSchemaFlattened && input.inputSchemaFlattened.schema) || {};
          t.inputs = Object.keys(schema.properties || {}).map((k) => `${k}${(schema.required || []).includes(k) ? '' : ' (optional)'}`);
          t.category = body.category;
        } catch { /* the sheet still names the action */ }
      }
      avas[id] = { name: agent.name, version: ref && ref.version, startContext, tools };
    } catch (e) { console.log(`AVA ${id}: ${describeError(e)}`); }
  }

  const sheet = { navigator: flow.name, navigatorVersion: version, at: new Date().toISOString(), lifecycle, journeys, avas };
  const outHtml = args.out && args.out !== true ? path.resolve(args.out) : path.join(navDir || process.cwd(), 'demo', 'mock-sheet.html');
  fs.mkdirSync(path.dirname(outHtml), { recursive: true });
  fs.writeFileSync(outHtml, html(sheet));
  writeJson(outHtml.replace(/\.html?$/i, '.json'), sheet);

  console.log(`${flow.name} v${version}: ${journeys.length} intents, ${Object.keys(avas).length} assistants`);
  for (const [id, a] of Object.entries(avas)) {
    const das = a.tools.filter((t) => t.type === 'DataAction');
    const missing = das.filter((t) => !t.mocks).length;
    const cases = das.reduce((n, t) => n + (t.mocks ? t.mocks.cases.length : 0), 0);
    console.log(`  ${a.name} v${a.version}: ${journeys.filter((j) => j.avaId === id).length} intents, ${das.length} data action${das.length === 1 ? '' : 's'} with ${cases} mock cases${missing ? `, ${missing} without local mocks` : ''}`);
  }
  for (const j of journeys.filter((x) => !x.avaId)) console.log(`  ${j.intent}: ${j.note || j.via}`.slice(0, 160));
  console.log(`\nsheet: ${outHtml}`);
})().catch((e) => {
  console.error(`mock-sheet: ${describeError(e)}`);
  process.exitCode = 1;
});
