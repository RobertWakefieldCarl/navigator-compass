#!/usr/bin/env node
'use strict';

// Navigator Compass `overview` mode: one self-contained HTML document describing everything a Navigator and
// its routed assistants do. Facts (intents, routes, versions, fields, wrap-up codes, ids, test counts) are read
// from the run's files; narrative comes from overview/content.json, which --scaffold pre-fills from those files
// and the agent completes. The build refuses while any "TODO" is left in the content.
//
//   node build-overview.js --navigator <.ava-lifecycle/<slug>> --scaffold [--force]
//   node build-overview.js --navigator <.ava-lifecycle/<slug>> [--content <file>] [--out <file.html>]

const fs = require('fs');
const path = require('path');
const { parseArgs } = require('./gc.js');
const { normalize } = require('./compass-state.js');

const LEGAL = 'Genesys does not provide legal or compliance advice.';

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/&quot;(.+?)&quot;/g, '&ldquo;$1&rdquo;');
const humanize = (s) => String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const shortName = (name) => String(name).split(' - ').pop().trim();
const lcFirst = (s) => String(s).charAt(0).toLowerCase() + String(s).slice(1);
// From counts, round normally but never show 100% for a miss; a stored ratio may already be rounded, so floor it.
const pctOf = (n, d) => { const v = ((n / d) * 100).toFixed(1); return `${v === '100.0' && n !== d ? '99.9' : v.replace(/\.0$/, '')}%`; };
const floorPct = (x) => `${(Math.floor(Math.round(x * 100000) / 100) / 10).toFixed(1).replace(/\.0$/, '')}%`;
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const word = (n) => WORDS[n] || String(n);

function loadRun(navDir) {
  const { compass } = normalize(readJson(path.join(navDir, 'compass.json')));
  const drafts = fs.readdirSync(navDir).filter((f) => /^\d+\.json$/.test(f)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
  const draftFile = drafts.find((f) => (readJson(path.join(navDir, f))._meta || {}).status === 'published')
    || (compass.modes && compass.modes.design && compass.modes.design.draft);
  if (!draftFile) throw new Error('no published Navigator draft (<n>.json) in ' + navDir);
  const draft = readJson(path.join(navDir, draftFile));
  const intents = draft.customerIntents.flatMap((c) => c.intents.map((i) => ({ ...i, category: c.name })));

  const lifeRoot = path.dirname(navDir);
  const artifacts = new Map();
  for (const dir of fs.readdirSync(lifeRoot)) {
    const p = path.join(lifeRoot, dir, 'design-artifact.json');
    if (!fs.existsSync(p)) continue;
    const d = readJson(p);
    if (d._meta && d._meta.agent_id) artifacts.set(d._meta.agent_id, { slug: dir, d });
  }

  const assets = [];
  for (const i of intents) if (i.asset && !assets.some((a) => a.id === i.asset.id)) assets.push(i.asset);
  const destinations = assets.map((asset) => {
    const dest = (compass.destinations || []).find((x) => x.id === asset.id);
    const avaId = asset.kind === 'ava' ? asset.id : dest && dest.ava;
    const art = avaId && artifacts.get(avaId);
    const names = intents.filter((i) => i.asset && i.asset.id === asset.id).map((i) => i.name);
    if (!art) return { asset, intents: names };
    const def = art.d.definition || {};
    return {
      asset,
      intents: names,
      ava: {
        slug: art.slug,
        id: avaId,
        name: art.d.name,
        description: art.d.description,
        version: art.d._meta.gc_version,
        status: art.d._meta.gc_status,
        ccaBound: art.d._meta.cca_bound || [],
        tools: def.tools || [],
      },
    };
  });

  const escalation = compass.escalation || {};
  const codesMeta = escalation.wrapUpCodes || {};
  let codes = [];
  if (codesMeta.catalog && fs.existsSync(path.join(navDir, codesMeta.catalog))) {
    const raw = readJson(path.join(navDir, codesMeta.catalog));
    codes = (Array.isArray(raw) ? raw : raw.codes || raw.wrapUpCodes || []).map((c) => c.name || c);
  }

  return {
    navDir,
    workspace: path.dirname(lifeRoot),
    compass,
    draft,
    draftFile,
    intents,
    destinations,
    assistants: destinations.filter((d) => d.ava),
    knowledge: (compass.knowledge || []).filter((k) => k.kind === 'knowledgeBase' || k.kind === 'knowledgeSetting'),
    queue: escalation.queue || null,
    codes,
    codePrefix: codesMeta.prefix || '',
    fields: ((draft.cca || [])[0] || {}).fields || [],
  };
}

function dataActions(run) {
  const seen = new Set();
  for (const a of run.assistants) for (const t of a.ava.tools) if (t.type === 'DataAction') seen.add((t.target && t.target.name) || t.name);
  return seen.size;
}

// ---------- scaffold ----------

function scaffold(run, contentPath, force) {
  if (fs.existsSync(contentPath) && !force) throw new Error(`${contentPath} exists; pass --force to overwrite`);
  const fieldLabels = {};
  for (const f of run.fields) fieldLabels[f.name] = humanize(f.name);
  for (const a of run.assistants) for (const f of a.ava.ccaBound) if (!fieldLabels[f]) fieldLabels[f] = humanize(f);
  const content = {
    out: path.relative(run.workspace, path.join(run.navDir, 'overview', 'overview.html')).replace(/\\/g, '/'),
    mockData: true,
    hero: { kicker: 'TODO customer · Genesys Cloud', title: `TODO the ${run.compass.name} and its assistants`, lead: 'TODO two or three sentences on what one call achieves', pills: ['TODO org label', 'Mock back-office data'] },
    navigator: {
      whatItDoes: [
        'Greets the caller and asks, in their own words, what they need.',
        'Understands {intents} reasons for calling.',
        'Routes each reason to the right assistant.',
        run.fields.length ? 'Captures up to {fields} details the caller volunteers and hands them to the assistant.' : 'TODO or delete',
      ],
      howChosen: ['TODO where the intents came from (website, peers, existing assets)'],
      fieldNote: 'Everything here is what the caller said, not verified data. Each assistant confirms a detail before using it, and none of it counts as proof of identity.',
    },
    flow: { branches: [{ title: 'Something fails', body: run.draft.errorLine || 'TODO' }] },
    routing: { speakOnlyLabel: 'Answered by the Navigator', speakOnlySub: 'TODO what it tells the caller' },
    fieldLabels,
    fieldGroups: [['Caller details', run.fields.map((f) => f.name)]],
    assistants: Object.fromEntries(run.assistants.map((a) => [a.ava.slug, {
      title: shortName(a.ava.name),
      tagline: a.ava.description || 'TODO',
      identity: 'TODO what identity check, if any',
      steps: ['TODO what it does on a call, in order, one sentence each'],
      tools: a.ava.tools.map((t) => [humanize(t.name), String(t.description || '').split('. ')[0].replace(/\.$/, '') + '.']),
      handoff: 'TODO when it connects to a worker (from its Escalation instruction)',
      leavesToWorker: 'TODO what it never does (from its role)',
    }])),
    identity: null,
    knowledge: run.knowledge.length ? { sub: 'TODO', bases: run.knowledge.map((k) => ({ name: shortName(k.name), note: `${k.articles ? `${k.articles} articles · ` : ''}TODO used by`, items: ['TODO topics'] })), note: '' } : null,
    conversation: { sub: 'TODO', cards: [{ title: 'On every call', items: ['TODO'] }, { title: 'Safety', items: ['TODO'] }], voice: run.compass.tts ? { title: 'Written for the production voice', text: 'Replies are tuned for {tts}: TODO', quote: '', quoteSource: '' } : null },
    handoff: { sub: 'TODO', items: ['TODO milestones, outcome, transfer line, AI summary, wrap-up code'], codeGroups: [] },
    testing: { routing: 'TODO one paragraph on the interrogation run', cards: [] },
    next: { todo: (run.compass.manualSteps || []).filter((s) => s.status !== 'done').map((s) => ({ title: 'TODO short label', body: s.what })), limits: ['TODO'] },
    footer: ['TODO where this was built and what is mocked.'],
  };
  fs.mkdirSync(path.dirname(contentPath), { recursive: true });
  fs.writeFileSync(contentPath, `${JSON.stringify(content, null, 2)}\n`);
  const todos = todoPaths(content).length;
  console.log(`build-overview: scaffolded ${contentPath} with ${todos} TODOs for ${run.assistants.length} assistants`);
}

// ---------- validation ----------

function todoPaths(obj, at = '', out = []) {
  if (typeof obj === 'string') { if (/\bTODO\b/.test(obj)) out.push(at || '(root)'); return out; }
  if (Array.isArray(obj)) obj.forEach((v, i) => todoPaths(v, `${at}[${i}]`, out));
  else if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) todoPaths(v, at ? `${at}.${k}` : k, out);
  return out;
}

function validate(run, content) {
  const errors = [];
  const warnings = [];
  const todos = todoPaths(content);
  if (todos.length) errors.push(`${todos.length} TODO(s) left in the content: ${todos.slice(0, 8).join(', ')}${todos.length > 8 ? ' …' : ''}`);
  for (const a of run.assistants) if (!(content.assistants || {})[a.ava.slug]) errors.push(`no content for assistant ${a.ava.slug}`);
  for (const d of run.destinations) if (!d.ava) warnings.push(`destination ${d.asset.name} (${d.asset.kind}) has no AVA design artifact; it is listed by name only`);
  const schema = new Set(run.fields.map((f) => f.name));
  const grouped = new Set();
  for (const [, list] of content.fieldGroups || []) for (const f of list) {
    if (!schema.has(f)) errors.push(`field group lists ${f}, which is not in the CCA schema`);
    grouped.add(f);
  }
  for (const f of schema) if (!grouped.has(f)) warnings.push(`CCA field ${f} is in no field group`);
  const groups = ((content.handoff || {}).codeGroups || []).map(([label, src]) => [label, new RegExp(src)]);
  if (groups.length) for (const c of run.codes) {
    const hits = groups.filter(([, re]) => re.test(c)).length;
    if (hits !== 1) errors.push(`wrap-up code "${c}" matches ${hits} code groups`);
  }
  for (const a of run.assistants) if (!a.ava.ccaBound.length && run.fields.length) warnings.push(`${a.ava.slug} has no _meta.cca_bound; "Reuses from the Navigator" will be empty`);
  return { errors, warnings };
}

// ---------- render ----------

const CSS = `
  :root { --navy:#1c2f5a; --deep:#121f3d; --ink:#1d2433; --muted:#5b6476; --line:#e3e7ee; --bg:#f6f8fb; --card:#fff; --accent:#d9932b; --ok:#1f7a4d; --soft:#eef2f8; }
  * { box-sizing:border-box; }
  html { scroll-behavior:smooth; }
  body { margin:0; font:15px/1.6 "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif; color:var(--ink); background:var(--bg); }
  a { color:var(--navy); }
  .hero { background:linear-gradient(135deg,var(--navy),var(--deep)); color:#fff; padding:56px 24px 64px; }
  .wrap { max-width:1080px; margin:0 auto; }
  .kicker { font-size:12px; letter-spacing:.12em; text-transform:uppercase; opacity:.75; margin:0 0 12px; }
  .hero h1 { font-size:36px; line-height:1.2; margin:0 0 16px; font-weight:650; max-width:820px; }
  .hero .lead { font-size:17px; max-width:780px; opacity:.92; margin:0 0 22px; }
  .pills { display:flex; flex-wrap:wrap; gap:8px; }
  .pill { font-size:12px; padding:4px 12px; border:1px solid rgba(255,255,255,.35); border-radius:999px; }
  nav.toc { position:sticky; top:0; z-index:5; background:rgba(255,255,255,.96); border-bottom:1px solid var(--line); backdrop-filter:blur(6px); }
  nav.toc .wrap { display:flex; gap:22px; overflow-x:auto; padding:12px 24px; white-space:nowrap; font-size:13px; }
  nav.toc a { text-decoration:none; color:var(--muted); }
  nav.toc a:hover { color:var(--navy); }
  main { padding:8px 24px 64px; }
  section { padding:40px 0 8px; }
  h2 { font-size:24px; margin:0 0 6px; color:var(--deep); }
  .sub { color:var(--muted); margin:0 0 22px; max-width:800px; }
  h3 { margin:0; font-size:19px; color:var(--deep); }
  h4 { margin:16px 0 6px; font-size:12px; letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
  .card > h4:first-child { margin-top:0; }
  .stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:12px; margin-top:28px; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px 18px; box-shadow:0 6px 20px rgba(18,31,61,.06); }
  .stat .n { font-size:28px; font-weight:650; color:var(--navy); line-height:1.1; }
  .stat .l { font-size:13px; color:var(--muted); margin-top:4px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:22px 24px; }
  .flow { display:grid; grid-template-columns:repeat(5,1fr); align-items:stretch; }
  .fstep { position:relative; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 14px 16px; margin-right:22px; }
  .fstep:not(:last-child)::after { content:""; position:absolute; right:-17px; top:50%; border:7px solid transparent; border-left:9px solid var(--accent); transform:translateY(-50%); }
  .fstep:last-child { margin-right:0; }
  .fstep .ft { font-weight:650; color:var(--deep); font-size:14px; margin-bottom:4px; }
  .fstep .fb { font-size:13px; color:var(--muted); line-height:1.5; }
  .fstep.nav { border-color:var(--navy); box-shadow:inset 0 0 0 1px var(--navy); }
  .branches { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:12px; margin-top:14px; }
  .branch { border-left:3px solid var(--accent); background:var(--card); border-radius:0 10px 10px 0; padding:10px 14px; font-size:13px; color:var(--muted); border-top:1px solid var(--line); border-right:1px solid var(--line); border-bottom:1px solid var(--line); }
  .branch b { color:var(--ink); display:block; font-size:14px; margin-bottom:2px; }
  .two { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  .mt { margin-top:16px; }
  ul.clean { margin:0; padding-left:18px; }
  ul.clean li { margin:4px 0; }
  table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:12px; overflow:hidden; font-size:14px; }
  th, td { text-align:left; padding:9px 14px; border-bottom:1px solid var(--line); vertical-align:top; }
  thead th { background:var(--soft); font-size:12px; letter-spacing:.05em; text-transform:uppercase; color:var(--muted); }
  tr.group th { background:#f9fafc; color:var(--deep); font-size:14px; padding-top:14px; }
  tr.group th span { font-weight:400; color:var(--muted); font-size:12px; margin-left:8px; }
  td.iname { width:38%; font-weight:600; }
  td.phr { color:var(--muted); font-size:13px; }
  .fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:12px; }
  .fields .card { padding:16px 18px; }
  .fields h4 { margin-top:0; }
  .chips { display:flex; flex-wrap:wrap; gap:6px; margin:0; }
  .chip { font-size:12px; padding:3px 10px; border-radius:999px; background:var(--soft); color:var(--deep); }
  .chip.line { background:#fff; color:var(--navy); border:1px solid #b9c4d8; padding:2px 9px; }
  .ava { background:var(--card); border:1px solid var(--line); border-radius:14px; margin-bottom:18px; overflow:hidden; break-inside:avoid; }
  .ava header { display:flex; gap:14px; align-items:flex-start; padding:18px 22px; border-bottom:1px solid var(--line); background:linear-gradient(180deg,#fbfcfe,#fff); }
  .avanum { flex:none; width:34px; height:34px; border-radius:50%; background:var(--navy); color:#fff; display:grid; place-items:center; font-weight:650; }
  .ava header > div:nth-child(2) { flex:1; }
  .tag { margin:2px 0 0; color:var(--muted); }
  .ver { flex:none; font-size:12px; color:var(--ok); border:1px solid #bfe0cd; background:#f1f9f4; border-radius:999px; padding:3px 10px; }
  .avagrid { display:grid; grid-template-columns:1.25fr 1fr; gap:24px; padding:6px 22px 4px; }
  .steps { margin:0; padding-left:20px; }
  .steps li { margin:6px 0; }
  .side p { margin:0; }
  ul.tools { list-style:none; margin:0; padding:0; }
  ul.tools li { margin:0 0 6px; font-size:13px; }
  ul.tools b { display:block; color:var(--ink); font-size:14px; }
  ul.tools span { color:var(--muted); }
  .avafoot { padding:12px 22px 16px; margin-top:10px; background:#fafbfd; border-top:1px solid var(--line); font-size:14px; }
  .avafoot p { margin:4px 0; }
  .avafoot b { color:var(--deep); }
  .steps-h { counter-reset:s; list-style:none; padding:0; margin:0; display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; }
  .steps-h li { counter-increment:s; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px; font-size:13px; color:var(--muted); }
  .steps-h li::before { content:counter(s); display:inline-grid; place-items:center; width:22px; height:22px; border-radius:50%; background:var(--accent); color:#fff; font-weight:650; font-size:12px; margin-bottom:6px; }
  .steps-h li b { display:block; color:var(--ink); font-size:14px; }
  .quote { border-left:3px solid var(--navy); padding:6px 14px; margin:10px 0 0; background:var(--soft); border-radius:0 8px 8px 0; font-size:14px; }
  .metric { display:flex; gap:16px; flex-wrap:wrap; margin:6px 0 12px; }
  .metric div { min-width:140px; }
  .metric .n { font-size:26px; font-weight:650; color:var(--ok); }
  .metric .l { font-size:13px; color:var(--muted); }
  .note { font-size:13px; color:var(--muted); }
  .todo li { margin:8px 0; }
  .todo li b { color:var(--deep); }
  details { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 20px; }
  summary { cursor:pointer; font-weight:600; color:var(--deep); }
  details table { margin-top:12px; font-size:13px; }
  details code { font-size:12px; color:var(--muted); }
  footer { border-top:1px solid var(--line); padding:24px; color:var(--muted); font-size:12.5px; background:#fff; }
  footer .wrap p { margin:4px 0; }
  @media (max-width: 860px) {
    .flow, .two, .avagrid { grid-template-columns:1fr; }
    .fstep { margin:0 0 18px; }
    .fstep:not(:last-child)::after { right:auto; left:50%; top:auto; bottom:-17px; border-left:7px solid transparent; border-top:9px solid var(--accent); transform:translateX(-50%); }
    .hero h1 { font-size:28px; }
  }
  @media print {
    nav.toc { display:none; }
    body { background:#fff; font-size:12px; }
    .hero, .avanum, .steps-h li::before { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    .hero { padding:28px 24px 48px; }
    section { padding-top:20px; }
  }`;

const ul = (items) => `<ul class="clean">${(items || []).map((i) => `<li>${md(i)}</li>`).join('')}</ul>`;
const card = (c) => `<div class="card">${c.h3 ? `<h3>${esc(c.h3)}</h3>` : ''}${c.note ? `<p class="note">${md(c.note)}</p>` : ''}${c.title ? `<h4>${esc(c.title)}</h4>` : ''}${c.text ? `<p style="margin:0">${md(c.text)}</p>` : ''}${c.items ? ul(c.items) : ''}</div>`;
const cards = (list) => (list && list.length ? `<div class="two">${list.map(card).join('')}</div>` : '');
const section = (id, title, sub, body) => `<section id="${id}"><h2>${esc(title)}</h2>${sub ? `<p class="sub">${md(sub)}</p>` : ''}${body}</section>`;

const deepMap = (v, fn) => (typeof v === 'string' ? fn(v) : Array.isArray(v) ? v.map((x) => deepMap(x, fn))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepMap(x, fn)])) : v);

function render(run, content) {
  const { compass, draft, intents } = run;
  const tts = compass.tts ? `${compass.tts.engine}${compass.tts.voice ? ` (${compass.tts.voice})` : ''}` : 'the production voice';
  const tok = (s) => String(s || '').replace(/\{tts\}/g, tts).replace(/\{intents\}/g, intents.length)
    .replace(/\{fields\}/g, run.fields.length).replace(/\{queue\}/g, run.queue ? run.queue.name : 'the worker queue');
  const c = deepMap({ ...content, handoff: content.handoff && { ...content.handoff, codeGroups: undefined } }, tok);
  if (content.handoff) c.handoff.codeGroups = content.handoff.codeGroups;
  const label = (f) => (c.fieldLabels || {})[f] || humanize(f);
  const A = run.assistants.map((d) => ({ ...d, c: c.assistants[d.ava.slug] }));
  const articles = run.knowledge.reduce((n, k) => n + (Number(k.articles) || 0), 0);
  const updated = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  const toc = [];
  const addToc = (id, t, html) => { if (html) toc.push(`<a href="#${id}">${esc(t)}</a>`); return html || ''; };

  const stats = [
    [intents.length, 'reasons for calling understood'],
    [A.length, `AI assistant${A.length === 1 ? '' : 's'} behind one number`],
    [dataActions(run), `back-office actions${c.mockData ? ' (mock)' : ''}`],
    articles ? [articles, `knowledge articles in ${run.knowledge.length} base${run.knowledge.length === 1 ? '' : 's'}`] : null,
    run.fields.length ? [run.fields.length, 'caller details carried forward'] : null,
    run.codes.length ? [run.codes.length, 'wrap-up codes for reporting'] : null,
  ].filter(Boolean).map(([n, l]) => `<div class="stat"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`).join('');

  const fstep = (t, b, cls = '') => `<div class="fstep ${cls}"><div class="ft">${esc(t)}</div><div class="fb">${b}</div></div>`;
  const flow = c.flow || {};
  const speakOnly = intents.filter((i) => !i.asset);
  const callHtml = section('call', 'How a call moves', flow.sub || 'Callers explain their need once; the assistant that picks up already knows it.', `
    <div class="flow">
      ${fstep('1. Caller dials', md(flow.dial || 'One number reaches the inbound call flow.'))}
      ${fstep('2. Navigator', `${draft.greetingLine ? `&ldquo;${esc(draft.greetingLine)}&rdquo; ` : ''}It asks how it can help, matches the answer to one of ${intents.length} reasons and notes what the caller said.`, 'nav')}
      ${fstep('3. Assistant flow', md(flow.assistantFlow || 'The matching assistant\'s bot flow records a milestone and starts the assistant.'))}
      ${fstep(`4. ${flow.helpTitle || 'Assistant helps'}`, md(flow.help || 'The assistant confirms what it heard, then answers, verifies, files or submits.'))}
      ${fstep('5. Wrap-up', md(flow.wrapUp || 'Resolved: the call ends with an outcome and a wrap-up code. Needs a person: a worker gets the call with an AI summary.'))}
    </div>
    ${(flow.branches || []).length ? `<div class="branches">${flow.branches.map((b) => `<div class="branch"><b>${esc(b.title)}</b>${md(b.body)}</div>`).join('')}</div>` : ''}`);

  const nav = c.navigator || {};
  const navHtml = section('navigator', 'The Navigator: one front door', nav.sub || 'An AI routing assistant at the start of every call. It works out where the caller needs to go and gets them there with their story intact.', `
    ${cards([{ title: 'What it does', items: nav.whatItDoes }, nav.howChosen ? { title: 'How its reasons were chosen', items: nav.howChosen } : null].filter(Boolean))}
    ${run.fields.length ? `<h4 style="margin-top:26px">The ${run.fields.length} details it can carry forward</h4>
    <div class="fields">${(c.fieldGroups || []).map(([g, list]) => `<div class="card"><h4>${esc(g)}</h4><p class="chips">${list.map((f) => `<span class="chip">${esc(label(f))}</span>`).join('')}</p></div>`).join('')}</div>
    ${nav.fieldNote ? `<p class="note" style="margin-top:10px">${md(nav.fieldNote)}</p>` : ''}` : ''}`);

  const routing = c.routing || {};
  const groups = run.destinations.map((d) => ({
    label: d.ava ? c.assistants[d.ava.slug].title : d.asset.name,
    sub: d.ava ? `Assistant v${d.ava.version}` : d.asset.kind,
    items: intents.filter((i) => i.asset && i.asset.id === d.asset.id),
  }));
  if (speakOnly.length) groups.push({ label: routing.speakOnlyLabel || 'Answered by the Navigator', sub: routing.speakOnlySub || '', items: speakOnly });
  const covered = groups.reduce((n, g) => n + g.items.length, 0);
  if (covered !== intents.length) throw new Error(`routing table covers ${covered} of ${intents.length} intents`);
  const routeHtml = section('routing', 'Where each reason for calling goes', `All ${intents.length} reasons, grouped by where they go, with two of the example phrases the Navigator was trained on.`, `
    <table><thead><tr><th>Reason for calling</th><th>What callers say</th></tr></thead><tbody>
    ${groups.filter((g) => g.items.length).map((g) => `<tr class="group"><th colspan="2">${esc(g.label)} <span>${g.items.length} reason${g.items.length === 1 ? '' : 's'}${g.sub ? ` · ${esc(g.sub)}` : ''}</span></th></tr>
      ${g.items.map((i) => `<tr><td class="iname">${esc(i.name)}</td><td class="phr">${(i.examplePhrases || []).slice(0, 2).map((p) => `&ldquo;${esc(p)}&rdquo;`).join('<br>')}</td></tr>`).join('')}`).join('')}
    </tbody></table>`);

  const avaCard = (d, n) => {
    const x = d.c;
    return `<article class="ava" id="ava-${n}">
      <header><div class="avanum">${n}</div><div><h3>${esc(x.title)}</h3><p class="tag">${md(x.tagline)}</p></div><span class="ver">v${esc(d.ava.version)}</span></header>
      <div class="avagrid">
        <div><h4>What it does on a call</h4><ol class="steps">${(x.steps || []).map((s) => `<li>${md(s)}</li>`).join('')}</ol></div>
        <div class="side">
          <h4>Reached from</h4><p class="chips">${d.intents.map((i) => `<span class="chip line">${esc(i)}</span>`).join('')}</p>
          <h4>Tools</h4><ul class="tools">${(x.tools || []).map(([t, desc]) => `<li><b>${esc(t)}</b><span>${md(desc)}</span></li>`).join('')}</ul>
          ${x.identity ? `<h4>Identity</h4><p>${md(x.identity)}</p>` : ''}
          ${d.ava.ccaBound.length ? `<h4>Reuses from the Navigator</h4><p class="chips">${d.ava.ccaBound.map((f) => `<span class="chip">${esc(label(f))}</span>`).join('')}</p>` : ''}
        </div>
      </div>
      <div class="avafoot">
        ${x.handoff ? `<p><b>Connects to a worker when</b> ${md(lcFirst(x.handoff))}</p>` : ''}
        ${x.leavesToWorker ? `<p><b>Leaves to a worker</b> ${md(lcFirst(x.leavesToWorker))}</p>` : ''}
      </div>
    </article>`;
  };
  const avaHtml = section('assistants', A.length === 1 ? 'The assistant' : `The ${word(A.length)} assistants`, c.assistantsSub || 'Each one picks up where the Navigator left off without asking the caller to repeat themselves, and stays within one job. Versions shown are the current published versions.', A.map((d, i) => avaCard(d, i + 1)).join(''));

  const idc = c.identity;
  const idHtml = idc ? section('identity', idc.title || 'Identity', idc.sub, `
    ${(idc.steps || []).length ? `<ol class="steps-h">${idc.steps.map((s) => `<li><b>${esc(s.title)}</b>${md(s.body)}</li>`).join('')}</ol>` : ''}
    ${(idc.cards || []).length ? `<div class="mt">${cards(idc.cards)}</div>` : ''}`) : '';

  const kc = c.knowledge;
  const kHtml = kc ? section('knowledge', kc.title || 'Knowledge', kc.sub, `
    ${cards((kc.bases || []).map((b) => ({ h3: b.name, note: b.note, items: b.items })))}
    ${kc.note ? `<p class="note" style="margin-top:10px">${md(kc.note)}</p>` : ''}`) : '';

  const cc = c.conversation;
  const cHtml = cc ? section('conversation', cc.title || 'How the assistants talk, and how they stay safe', cc.sub, `
    ${cards(cc.cards)}
    ${cc.voice ? `<div class="card mt"><h4>${esc(cc.voice.title || 'Written for the production voice')}</h4><p style="margin:0">${md(tok(cc.voice.text))}</p>
      ${cc.voice.quote ? `<div class="quote">&ldquo;${esc(cc.voice.quote)}&rdquo;${cc.voice.quoteSource ? ` <span class="note">— ${esc(cc.voice.quoteSource)}</span>` : ''}</div>` : ''}</div>` : ''}`) : '';

  const hc = c.handoff;
  const codeGroups = ((hc || {}).codeGroups || []).map(([g, src]) => [g, new RegExp(src)]);
  const chip = (code) => `<span class="chip">${esc(run.codePrefix ? code.replace(run.codePrefix, '') : code)}</span>`;
  const codesHtml = run.codes.length ? `<div class="card"><h4>Wrap-up codes</h4>${codeGroups.length
    ? codeGroups.map(([g, re]) => { const list = run.codes.filter((x) => re.test(x)); return `<p style="margin:10px 0 4px"><b>${esc(g)}</b> <span class="note">(${list.length})</span></p><p class="chips">${list.map(chip).join('')}</p>`; }).join('')
    : `<p class="chips">${run.codes.map(chip).join('')}</p>`}</div>` : '';
  const hHtml = hc ? section('handoff', hc.title || 'When a person takes over', hc.sub, `<div class="two"><div class="card"><h4>${esc(hc.itemsTitle || 'In every assistant\'s flow')}</h4>${ul((hc.items || []).map(tok))}</div>${codesHtml}</div>`) : '';

  const ti = (compass.modes || {}).interrogate;
  const tc = c.testing || {};
  let routingCard = '';
  if (ti) {
    const total = ti.utterances || ti.total;
    const correct = ti.correct != null ? ti.correct : null;
    const routed = ti.routedCorrect != null ? ti.routedCorrect : null;
    const acc = correct != null && total ? pctOf(correct, total) : ti.accuracy != null ? floorPct(ti.accuracy) : null;
    const racc = routed != null && total ? pctOf(routed, total) : ti.routingAccuracy != null ? floorPct(ti.routingAccuracy) : null;
    routingCard = `<div class="card"><h3>Navigator routing</h3><div class="metric">
      ${total ? `<div><div class="n">${esc(total)}</div><div class="l">new caller phrasings</div></div>` : ''}
      ${acc ? `<div><div class="n">${acc}</div><div class="l">matched the right reason${correct != null ? ` (${correct} of ${total})` : ''}</div></div>` : ''}
      ${racc ? `<div><div class="n">${racc}</div><div class="l">reached the right destination${routed != null ? ` (${routed} of ${total})` : ''}</div></div>` : ''}
    </div>${tc.routing ? `<p style="margin:0">${md(tok(tc.routing))}</p>` : ''}
    <p class="note">These results come from simulated classifiers reading the published intent definitions. They measure how cleanly the reasons are separated, not the live Genesys classifier, which still needs live test calls.</p></div>`;
  }
  const tHtml = routingCard || (tc.cards || []).length ? section('testing', 'How it was tested', tc.sub || `Everything below ran against the published versions.${c.mockData ? ' Back-office data is mock data.' : ''}`,
    `${routingCard}${(tc.cards || []).length ? `<div class="mt">${cards(tc.cards.map((x) => ({ h3: x.title, items: x.items })))}</div>` : ''}`) : '';

  const nc = c.next || {};
  const nHtml = (nc.todo || []).length || (nc.limits || []).length ? section('next', 'Before production', nc.sub || 'What a production rollout still needs, and the limits worth knowing now.', `
    <div class="two">
      <div class="card"><h4>Still to do</h4><ul class="clean todo">${(nc.todo || []).map((t) => `<li><b>${esc(t.title)}.</b> ${md(tok(t.body))}</li>`).join('')}</ul></div>
      ${(nc.limits || []).length ? `<div class="card"><h4>Limits by design</h4>${ul(nc.limits.map(tok))}</div>` : ''}
    </div>`) : '';

  const ref = [
    ['Navigator bot flow', compass.name, (draft._meta || {}).version, (compass.flowIds || {}).botFlowId],
    ['Inbound call flow', (compass.flowIds || {}).inboundCallFlowName || 'Calls the Navigator', '', (compass.flowIds || {}).inboundCallFlowId],
    ...(draft.customerIntents || []).map((cat) => ['Intent category', `${cat.name} (${cat.intents.length} intents)`, '', cat.id]),
    ...(draft.cca || []).map((s) => ['Caller context schema', `${s.name} (${(s.fields || []).length} fields)`, s.version || '', s.id]),
    ...A.map((d) => ['Assistant', d.ava.name, d.ava.version, d.ava.id]),
    ...run.destinations.filter((d) => d.asset.kind !== 'ava').map((d) => [humanize(d.asset.kind === 'botflow' ? 'bot flow' : d.asset.kind), d.asset.name, '', d.asset.id]),
    run.queue ? ['Queue', run.queue.name, '', run.queue.id] : null,
    ...run.knowledge.map((k) => ['Knowledge base', `${k.name}${k.articles ? ` (${k.articles} articles)` : ''}`, '', k.id]),
  ].filter((r) => r && r[3]);
  const refHtml = section('reference', 'Reference', '', `<details><summary>Genesys Cloud objects</summary><table>
    <thead><tr><th>Object</th><th>Name</th><th>Version</th><th>ID</th></tr></thead>
    <tbody>${ref.map(([o, n, v, id]) => `<tr><td>${esc(o)}</td><td>${esc(n)}</td><td>${esc(v)}</td><td><code>${esc(id)}</code></td></tr>`).join('')}</tbody></table></details>`);

  const footer = [...(c.footer || [])];
  if (!footer.some((f) => f.includes(LEGAL))) footer.push(LEGAL);

  const body = [
    addToc('call', 'How a call moves', callHtml),
    addToc('navigator', 'The Navigator', navHtml),
    addToc('routing', 'Routing', routeHtml),
    addToc('assistants', 'The assistants', avaHtml),
    addToc('identity', (idc && idc.tocLabel) || 'Identity', idHtml),
    addToc('knowledge', 'Knowledge', kHtml),
    addToc('conversation', 'Conversation and safety', cHtml),
    addToc('handoff', 'Worker handoff', hHtml),
    addToc('testing', 'Testing', tHtml),
    addToc('next', 'Before production', nHtml),
    addToc('reference', 'Reference', refHtml),
  ].join('\n');
  const hero = c.hero || {};

  return `<!doctype html>
<html lang="${esc((compass.language || 'en-US').split('-')[0])}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(hero.title || compass.name)} — what it does</title>
<style>${CSS}
</style>
</head>
<body>
<div class="hero"><div class="wrap">
  ${hero.kicker ? `<p class="kicker">${esc(hero.kicker)}</p>` : ''}
  <h1>${esc(hero.title || compass.name)}</h1>
  ${hero.lead ? `<p class="lead">${md(hero.lead)}</p>` : ''}
  <div class="pills">${[...(hero.pills || []), `Updated ${updated}`].map((p) => `<span class="pill">${esc(p)}</span>`).join('')}</div>
</div></div>
<nav class="toc"><div class="wrap"><a href="#glance">At a glance</a>${toc.join('')}</div></nav>
<main><div class="wrap">
<section id="glance" style="padding-top:0"><div class="stats">${stats}</div></section>
${body}
</div></main>
<footer><div class="wrap">${footer.map((f) => `<p>${md(f)}</p>`).join('')}</div></footer>
</body>
</html>
`;
}

// ---------- main ----------

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.navigator || args.help) {
    console.log('Usage: node build-overview.js --navigator <.ava-lifecycle/<slug>> [--scaffold [--force]] [--content <file>] [--out <file.html>]');
    process.exit(args.help ? 0 : 1);
  }
  const navDir = path.resolve(args.navigator);
  const run = loadRun(navDir);
  const contentPath = path.resolve(args.content || path.join(navDir, 'overview', 'content.json'));
  if (args.scaffold) return scaffold(run, contentPath, !!args.force);

  if (!fs.existsSync(contentPath)) throw new Error(`no content at ${contentPath}; run with --scaffold first`);
  const content = readJson(contentPath);
  const { errors, warnings } = validate(run, content);
  for (const w of warnings) console.warn(`  warn   ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`  error  ${e}`);
    process.exit(1);
  }
  const out = path.resolve(args.out || (content.out ? path.join(run.workspace, content.out) : path.join(navDir, 'overview', 'overview.html')));
  const html = render(run, content);
  const leftover = html.match(/\{(tts|intents|fields|queue)\}/);
  if (leftover) throw new Error(`unreplaced token ${leftover[0]}`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  console.log(`build-overview: ${out} (${Math.round(Buffer.byteLength(html) / 1024)} KB) · ${run.intents.length} intents · ${run.assistants.length} assistants · ${run.codes.length} wrap-up codes · draft ${run.draftFile}`);
}

try { main(); } catch (err) { console.error(`build-overview: ${err.message}`); process.exit(1); }
