#!/usr/bin/env node
'use strict';

// Removes what a Navigator Compass run created in the org, from the created ledger in
// compass.json (teardown.md). Dry run by default: prints the plan, writes it, deletes nothing.
//
//   node teardown.js --navigator <dir> [--include-inferred] [--only type,type] [--keep id,id]
//                    [--force-queue] [--apply]
//
// Recorded items are selected; items inferred from older compass keys are listed but left alone
// unless --include-inferred. Anything another object still uses (a call route, a flow outside the
// teardown, a queue with members) is blocked with the reason. The CCA schema and flow outcomes
// have no delete endpoint and AVAs are removed by hand; the plan names them.

const fs = require('fs');
const path = require('path');
const { describeError, makeClient, pageAll, parseArgs, readJson, writeJson } = require('./gc.js');
const architect = require('./architect.js');
const state = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
const list = (v) => String(v && v !== true ? v : '').split(',').map((x) => x.trim()).filter(Boolean);
const only = list(args.only);
const keep = new Set(list(args.keep));

// Consumers before what they consume.
const ORDER = ['inboundCallFlow', 'botFlow', 'wrapperFlow', 'dataAction', 'knowledgeSetting', 'knowledgeSource', 'knowledgeBase', 'summarySetting', 'queue', 'wrapUpCode', 'flowMilestone', 'customerIntent', 'intentCategory', 'flowOutcome', 'ccaSchema', 'ava'];
const PATH = {
  inboundCallFlow: (id) => `/api/v2/flows/${id}`,
  botFlow: (id) => `/api/v2/flows/${id}`,
  wrapperFlow: (id) => `/api/v2/flows/${id}`,
  dataAction: (id) => `/api/v2/integrations/actions/${id}`,
  knowledgeSetting: (id) => `/api/v2/knowledge/settings/${id}`,
  knowledgeSource: (id) => `/api/v2/knowledge/sources/${id}`,
  knowledgeBase: (id) => `/api/v2/knowledge/knowledgebases/${id}`,
  summarySetting: (id) => `/api/v2/conversations/summaries/settings/${id}`,
  queue: (id) => `/api/v2/routing/queues/${id}`,
  wrapUpCode: (id) => `/api/v2/routing/wrapupcodes/${id}`,
  flowMilestone: (id) => `/api/v2/flows/milestones/${id}`,
  customerIntent: (id) => `/api/v2/intents/customerintents/${id}`,
  intentCategory: (id) => `/api/v2/intents/categories/${id}`,
};
const DEPENDENCY_TYPE = { inboundCallFlow: 'INBOUNDCALLFLOW', botFlow: 'BOTFLOW', wrapperFlow: 'BOTFLOW', dataAction: 'DATAACTION', queue: 'QUEUE' };
const CANNOT = {
  ccaSchema: 'permanent: a conversation custom attribute schema cannot be deleted',
  flowOutcome: 'permanent here: flow outcomes have no delete endpoint; remove it in Architect if it must go',
  ava: 'manual: delete the AVA in the AI Studio UI after checking nothing else routes to it',
};

async function exists(client, item) {
  try {
    const { body } = await client.request('GET', PATH[item.type](item.id));
    if (body && body.deleted === true) return { gone: true };
    return { gone: false, body };
  } catch (e) {
    if (e.status === 404) return { gone: true };
    throw e;
  }
}

async function ivrsUsing(client, flowId) {
  const ivrs = await pageAll(client, '/api/v2/architect/ivrs', {}, { pageSize: 100 });
  return ivrs.filter((r) => [r.openHoursFlow, r.closedHoursFlow, r.holidayHoursFlow].some((f) => f && f.id === flowId)).map((r) => r.name);
}

async function wrapUpCodesFromCatalog(client, navDir, compass) {
  const w = (compass.escalation && compass.escalation.wrapUpCodes) || {};
  const file = w.catalog && path.resolve(navDir, w.catalog);
  if (!file || !fs.existsSync(file)) return [];
  const doc = readJson(file);
  const names = (Array.isArray(doc) ? doc : doc.codes || []).map((c) => c.name).filter(Boolean);
  const out = [];
  for (const name of names) {
    const { body } = await client.request('GET', '/api/v2/routing/wrapupcodes', { query: { name, pageSize: 25 } });
    const hit = ((body && body.entities) || []).find((c) => c.name === name);
    if (hit) out.push({ type: 'wrapUpCode', id: hit.id, name, inferred: true });
  }
  return out;
}

(async () => {
  if (!args.navigator || args.navigator === true) throw new Error('--navigator <dir> is required');
  const navDir = path.resolve(args.navigator);
  const { compass } = state.load(navDir);
  const { client } = makeClient(args);

  const recorded = (compass.created || []).filter((x) => !x.deletedAt).map((x) => ({ ...x, inferred: false }));
  const items = [...recorded];
  const add = (x) => { if (x.id && !items.some((i) => i.id === x.id)) items.push(x); };
  for (const x of state.inferCreated(compass)) add(x);
  for (const x of await wrapUpCodesFromCatalog(client, navDir, compass)) add(x);
  for (const cat of items.filter((i) => i.type === 'intentCategory')) {
    try {
      const intents = await pageAll(client, '/api/v2/intents/customerintents', { categoryId: cat.id }, { pageSize: 100 });
      for (const ci of intents) add({ type: 'customerIntent', id: ci.id, name: ci.name, inferred: cat.inferred, from: `category ${cat.name || cat.id}` });
    } catch (e) { cat.note = `intents not listed: ${describeError(e)}`; }
  }

  const plan = [];
  for (const item of items.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))) {
    const p = { ...item, action: 'delete', reason: '' };
    if (CANNOT[item.type] || item.permanent) { p.action = item.type === 'ava' ? 'manual' : 'cannot'; p.reason = CANNOT[item.type] || 'permanent'; }
    else if (keep.has(item.id)) { p.action = 'keep'; p.reason = '--keep'; }
    else if (only.length && !only.includes(item.type)) { p.action = 'keep'; p.reason = 'not in --only'; }
    else if (item.inferred && !args['include-inferred']) { p.action = 'keep'; p.reason = 'inferred from older keys; pass --include-inferred after checking it'; }
    plan.push(p);
  }
  for (const cat of plan.filter((p) => p.type === 'intentCategory' && p.action === 'delete')) {
    const kept = plan.filter((p) => p.type === 'customerIntent' && p.from === `category ${cat.name || cat.id}` && p.action !== 'delete');
    if (kept.length) { cat.action = 'blocked'; cat.reason = `${kept.length} of its customer intents are kept; select them too or keep the category`; }
  }
  const selected = new Set(plan.filter((p) => p.action === 'delete').map((p) => p.id));

  for (const p of plan.filter((x) => x.action === 'delete')) {
    try {
      const ex = await exists(client, p);
      if (ex.gone) { p.action = 'gone'; p.reason = 'already deleted'; continue; }
      if (!p.name && ex.body && ex.body.name) p.name = ex.body.name;
      if (p.type === 'queue' && ex.body && ex.body.memberCount && !args['force-queue']) { p.action = 'blocked'; p.reason = `${ex.body.memberCount} members; pass --force-queue to delete anyway`; continue; }
      if (DEPENDENCY_TYPE[p.type]) {
        const users = (await architect.consumers(client, p.id, DEPENDENCY_TYPE[p.type]).catch(() => [])).filter((u) => u.id !== p.id && !selected.has(u.id));
        if (users.length) { p.action = 'blocked'; p.reason = `used by ${users.map((u) => `${u.type} ${u.name}`).join(', ')}`; continue; }
      }
      if (p.type === 'inboundCallFlow') {
        const routes = await ivrsUsing(client, p.id);
        if (routes.length) { p.action = 'blocked'; p.reason = `call route${routes.length === 1 ? '' : 's'} ${routes.join(', ')} still point here; remove or repoint them in Admin > Call Routing first`; }
      }
    } catch (e) { p.action = 'blocked'; p.reason = `not checked: ${describeError(e)}`; }
  }

  const label = { delete: args.apply ? 'DELETE' : 'would delete', blocked: 'BLOCKED', keep: 'keep', cannot: 'cannot', manual: 'manual', gone: 'gone' };
  console.log(`teardown plan for ${compass.name} (${args.apply ? 'apply' : 'dry run'})`);
  plan.forEach((p, i) => {
    console.log(`  ${label[p.action].padEnd(12)} ${p.type.padEnd(16)} ${p.name ? `${p.name} ` : ''}${p.id}${p.inferred ? ' (inferred)' : ''}`);
    const next = plan[i + 1];
    if (p.reason && (!next || next.reason !== p.reason)) console.log(`  ${''.padEnd(12)} ^ ${p.reason}`);
  });
  const counts = plan.reduce((m, p) => { m[p.action] = (m[p.action] || 0) + 1; return m; }, {});
  console.log(`\n${Object.entries(counts).map(([k, v]) => `${v} ${label[k]}`).join(', ')}`);

  const dir = path.join(navDir, 'teardown', new Date().toISOString().slice(0, 10));
  if (!args.apply) {
    writeJson(path.join(dir, 'plan.json'), plan);
    console.log(`plan: ${path.join(dir, 'plan.json')}\nNothing was deleted. Show the plan to the user; --apply deletes the "would delete" rows.`);
    return;
  }

  const results = [];
  for (const p of plan.filter((x) => x.action === 'delete')) {
    try {
      const query = p.type === 'queue' && args['force-queue'] ? { forceDelete: true } : undefined;
      await client.request('DELETE', PATH[p.type](p.id), query ? { query } : {});
      results.push({ ...p, result: 'deleted', at: new Date().toISOString() });
      console.log(`  deleted ${p.type} ${p.name || p.id}`);
    } catch (e) {
      results.push({ ...p, result: 'failed', error: describeError(e) });
      console.log(`  FAILED ${p.type} ${p.name || p.id}: ${describeError(e)}`);
    }
  }
  writeJson(path.join(dir, 'result.json'), { plan, results });
  state.update(navDir, (c) => {
    c.created = c.created || [];
    for (const r of results.filter((x) => x.result === 'deleted')) {
      const e = c.created.find((x) => x.id === r.id);
      if (e) e.deletedAt = r.at;
      else c.created.push({ type: r.type, id: r.id, name: r.name || '', by: 'teardown.js (inferred)', deletedAt: r.at });
    }
    c.modes = c.modes || {};
    c.modes.teardown = { ranAt: new Date().toISOString(), deleted: results.filter((x) => x.result === 'deleted').length, failed: results.filter((x) => x.result === 'failed').length, result: path.relative(navDir, path.join(dir, 'result.json')).split(path.sep).join('/') };
  });
  console.log(`\nresult: ${path.join(dir, 'result.json')}`);
  const left = plan.filter((p) => ['cannot', 'manual', 'blocked'].includes(p.action));
  if (left.length) console.log(`${left.length} item${left.length === 1 ? '' : 's'} left in the org; see the plan for why.`);
  if (results.some((r) => r.result === 'failed')) process.exitCode = 1;
})().catch((e) => {
  console.error(`teardown: ${describeError(e)}`);
  process.exitCode = 1;
});
