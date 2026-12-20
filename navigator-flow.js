#!/usr/bin/env node
'use strict';

// Read, patch and publish a live Navigator without rebuilding it. Navigator bot flows do not export
// to YAML, but a version's configuration JSON can be edited and saved as a new version. Every
// publish keeps the configuration it replaced, so rollback is one more publish.
//
//   node navigator-flow.js read     --flow <id|name> [--out <dir>]
//   node navigator-flow.js show     --config <file>
//   node navigator-flow.js pins     --flow <id|name> [--write-ops <file>]
//   node navigator-flow.js patch    --config <file> --ops <ops.json> [--out <file>]
//   node navigator-flow.js publish  --flow <id|name> --config <file> [--apply] [--navigator <dir>] [--force-stale]
//   node navigator-flow.js rollback --flow <id|name> --config <file> [--apply] [--navigator <dir>]
//
// read saves <out>/<flow-slug>.v<published>.config.json, and <flow-slug>.latest.config.json when
// the latest saved version differs. patch is offline except that route ops look up their bot flows.
// publish and rollback are dry runs until --apply. ops.json is a list applied in order:
//
//   [ { "op": "greeting", "text": "Thanks for calling Acme." }          or { "op": "greeting", "remove": true }
//     { "op": "apologies", "noInput": ["Sorry, I didn't hear anything."], "noMatch": ["Sorry, I didn't get that."] }
//     { "op": "wire", "catchAll": "<action name|id>", "failure": "error", "timeout": "error" }
//     { "op": "callerWords" }                                           Flow.CallerRequest / caller_request
//     { "op": "repin", "avas": { "<ava id>": "5.0" } }
//     { "op": "route", "flowId": "<bot flow id>", "intents": ["Billing"], "catchAll": true, "callerWords": true }
//     { "op": "kbSwap", "from": "<kb id>", "to": "<kb id>" }
//     { "op": "kbFallback", "contract": "<flattened data action file>", "knowledgeBaseId": "<kb id>",
//       "closing": "If you need anything else, please call back. Goodbye." } ]

const fs = require('fs');
const path = require('path');
const { describeError, makeClient, parseArgs, readJson, slugify, writeJson } = require('./gc.js');
const architect = require('./architect.js');
const nav = require('./navigator-config.js');
const state = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const need = (k) => {
  if (!args[k] || args[k] === true) throw new Error(`--${k} is required for ${cmd}`);
  return args[k];
};
const metaPath = (file) => file.replace(/\.json$/, '.meta.json');

function printSummary(s) {
  console.log(`${s.name}: ${s.actionCount} actions, ${s.routes.length} intents`);
  console.log(`  greeting: ${s.greeting ? `"${s.greeting.text}"${s.greeting.asksQuestion ? '  << asks a question; the Agentic Ask asks its own' : ''}` : 'none (the Agentic Ask speaks first)'}`);
  console.log(`  apologies: ${s.apologies ? `no input ${s.apologies.noInput.length}, no match ${s.apologies.noMatch.length}` : 'user input settings not saved in this configuration'}`);
  console.log(`  unwired: ${s.unwired.length ? s.unwired.join(', ') : 'none'}`);
  const byType = {};
  for (const r of s.routes) byType[r.type] = (byType[r.type] || 0) + 1;
  console.log(`  routes: ${Object.entries(byType).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  for (const a of s.directAvas) console.log(`  direct AVA: ${a.name} pinned at ${a.version}`);
  for (const f of s.botFlows) console.log(`  bot flow: ${f.name}`);
  const words = s.routes.filter((r) => r.type === 'botflow' || r.type === 'ava');
  if (words.length) console.log(`  caller words passed on: ${words.filter((r) => r.callerWords).length} of ${words.length} routed intents`);
  if (s.kbFallback) console.log(`  Max No Matches knowledge lookup: ${s.kbFallback.action} -> knowledge base ${s.kbFallback.knowledgeBaseId}`);
}

// The fields a reader of the flow cares about, for comparing an intended configuration with a readback.
function fingerprint(config) {
  const s = nav.summarize(config);
  return JSON.stringify({
    greeting: s.greeting && s.greeting.text,
    apologies: s.apologies && [s.apologies.noInput, s.apologies.noMatch],
    paths: s.paths.map((p) => [p.label, p.next && p.next.name, p.route.type, p.route.flowId || p.route.avaId || null, p.route.version || null, p.route.callerWords || false]),
    kb: s.kbFallback,
  });
}

async function read(client) {
  const flow = await architect.resolveFlow(client, need('flow'), 'BOT');
  const out = path.resolve(args.out && args.out !== true ? args.out : 'flows');
  const { version, config } = await architect.publishedConfig(client, flow.id);
  const base = path.join(out, `${slugify(flow.name)}.v${version}.config.json`);
  writeJson(base, config);
  writeJson(metaPath(base), { flowId: flow.id, flowName: flow.name, baseVersion: version, readAt: new Date().toISOString() });
  console.log(`published ${version}: ${base}`);
  try {
    const latest = await architect.latestConfig(client, flow.id);
    if (fingerprint(latest) !== fingerprint(config)) {
      const file = path.join(out, `${slugify(flow.name)}.latest.config.json`);
      writeJson(file, latest);
      console.log(`latest saved version differs from the published one (unpublished Architect edits): ${file}`);
    } else console.log('latest saved version matches the published one');
  } catch (e) {
    console.log(`could not read the latest saved configuration: ${describeError(e)}`);
  }
  printSummary(nav.summarize(config));
}

async function pins(client) {
  const flow = await architect.resolveFlow(client, need('flow'), 'BOT');
  const { version, config } = await architect.publishedConfig(client, flow.id);
  const s = nav.summarize(config);
  if (!s.directAvas.length) {
    console.log(`${flow.name} ${version} calls no AVA directly; wrapper routes use the latest published AVA version, so nothing to repin.`);
    return;
  }
  const avas = {};
  for (const a of s.directAvas) {
    const { body: agent } = await client.request('GET', `/api/v2/agentic/virtualagents/${a.id}`);
    const latest = agent.latestProductionReadyVersion && agent.latestProductionReadyVersion.version;
    const behind = latest && String(latest) !== String(a.version);
    console.log(`${a.name}: pinned ${a.version}, latest ProductionReady ${latest || 'none'}${behind ? '  << behind' : ''}`);
    if (behind) avas[a.id] = String(latest);
  }
  if (!Object.keys(avas).length) { console.log('every direct route is on the latest ProductionReady version'); return; }
  if (args['write-ops'] && args['write-ops'] !== true) {
    writeJson(path.resolve(args['write-ops']), [{ op: 'repin', avas }]);
    console.log(`wrote ${args['write-ops']}`);
  }
}

async function patch() {
  const file = path.resolve(need('config'));
  const config = readJson(file);
  const ops = readJson(path.resolve(need('ops')));
  if (!Array.isArray(ops)) throw new Error('ops must be a list of { op, ... }');
  const ctx = { flowInfo: {} };
  for (const o of ops) {
    if (o.op === 'kbFallback' && typeof o.contract === 'string') o.contract = readJson(path.resolve(path.dirname(path.resolve(args.ops)), o.contract));
  }
  const routes = ops.filter((o) => o.op === 'route');
  if (routes.length) {
    const { client } = makeClient(args);
    for (const o of routes) {
      const flow = await architect.getFlow(client, o.flowId);
      if (flow.type !== 'BOT' && flow.type !== 'DIGITALBOT') throw new Error(`${flow.name} is a ${flow.type} flow; route needs a bot flow`);
      ctx.flowInfo[flow.id] = flow;
    }
  }
  const { config: next, changes } = nav.applyOps(config, ops, ctx);
  const { errors, warnings } = nav.check(next);
  for (const c of changes) console.log(`  ${c}`);
  for (const w of warnings) console.log(`  warn  ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`  error ${e}`);
    throw new Error('the patched configuration has structural errors; nothing written');
  }
  const out = path.resolve(args.out && args.out !== true ? args.out : file.replace(/(\.v[^.]+(\.\d+)?)?\.config\.json$/, '.patched.config.json'));
  if (out === file) throw new Error('--out would overwrite the source configuration');
  writeJson(out, next);
  const baseMeta = fs.existsSync(metaPath(file)) ? readJson(metaPath(file)) : {};
  writeJson(metaPath(out), { ...baseMeta, source: path.basename(file), ops: ops.map((o) => (o.op === 'kbFallback' ? { ...o, contract: o.contract && o.contract.id } : o)), changes, patchedAt: new Date().toISOString() });
  console.log(`wrote ${out}`);
}

async function publish(client, label) {
  const file = path.resolve(need('config'));
  const config = readJson(file);
  const flow = await architect.resolveFlow(client, need('flow'), 'BOT');
  if (config.name && config.name !== flow.name) throw new Error(`the configuration is for "${config.name}", not "${flow.name}"`);
  const meta = fs.existsSync(metaPath(file)) ? readJson(metaPath(file)) : null;
  const { version: live, config: liveConfig } = await architect.publishedConfig(client, flow.id);
  if (label === 'publish' && meta && meta.baseVersion && String(meta.baseVersion) !== String(live) && !args['force-stale']) {
    throw new Error(`the patch was built from ${meta.baseVersion} but ${live} is now published; read the flow again and re-patch, or pass --force-stale`);
  }
  const { errors, warnings } = nav.check(config);
  for (const w of warnings) console.log(`  warn  ${w}`);
  if (errors.length) { for (const e of errors) console.error(`  error ${e}`); throw new Error('the configuration has structural errors'); }

  const before = nav.summarize(liveConfig);
  const after = nav.summarize(config);
  console.log(`${flow.name}: published ${live}`);
  const diff = [];
  if ((before.greeting && before.greeting.text) !== (after.greeting && after.greeting.text)) diff.push(`greeting: ${before.greeting ? `"${before.greeting.text}"` : 'none'} -> ${after.greeting ? `"${after.greeting.text}"` : 'none'}`);
  if (JSON.stringify(before.apologies) !== JSON.stringify(after.apologies)) diff.push(`apologies: ${before.apologies ? `${before.apologies.noInput.length}/${before.apologies.noMatch.length}` : 'unset'} -> ${after.apologies ? `${after.apologies.noInput.length}/${after.apologies.noMatch.length}` : 'unset'} (no input/no match)`);
  for (const p of after.paths) {
    const b = before.paths.find((x) => x.outputId === p.outputId);
    const was = b && b.next ? b.next.name : 'unwired';
    const now = p.next ? p.next.name : 'unwired';
    const pinWas = b && b.route.version;
    if (was !== now || pinWas !== p.route.version || (b && b.route.callerWords) !== p.route.callerWords) diff.push(`${p.label}: ${was}${pinWas ? ` @${pinWas}` : ''} -> ${now}${p.route.version ? ` @${p.route.version}` : ''}${p.route.callerWords && !(b && b.route.callerWords) ? ' (+ caller words)' : ''}`);
  }
  if (JSON.stringify(before.kbFallback) !== JSON.stringify(after.kbFallback)) diff.push(`knowledge lookup: ${JSON.stringify(before.kbFallback)} -> ${JSON.stringify(after.kbFallback)}`);
  console.log(diff.length ? `changes against ${live}:\n  ${diff.join('\n  ')}` : `no visible change against ${live}`);

  const dir = path.dirname(file);
  const rollbackFile = path.join(dir, `${slugify(flow.name)}.v${live}.config.json`);
  if (!args.apply) {
    console.log(`\ndry run. --apply saves ${path.basename(rollbackFile)} for rollback, then saves and publishes this configuration.`);
    return;
  }
  if (!fs.existsSync(rollbackFile)) writeJson(rollbackFile, liveConfig);
  console.log(`rollback configuration: ${rollbackFile}`);
  const result = await architect.publishConfig(client, flow.id, config, { log: (m) => console.log(`  ${m}`) });
  console.log(`published ${result.from} -> ${result.to}`);
  const readback = await architect.versionConfig(client, flow.id, result.to);
  const readFile = path.join(dir, `${slugify(flow.name)}.v${result.to}.config.json`);
  writeJson(readFile, readback);
  const match = fingerprint(readback) === fingerprint(config);
  console.log(match ? `readback ${result.to} matches the intended configuration` : `readback ${result.to} DIFFERS from the intended configuration; compare ${path.basename(readFile)} with ${path.basename(file)}`);
  const record = { flowId: flow.id, flowName: flow.name, how: 'navigator-flow', action: label, fromVersion: String(result.from), toVersion: String(result.to), rollbackConfig: rollbackFile, readback: readFile, readbackMatches: match, changes: (meta && meta.changes) || diff };
  writeJson(path.join(dir, `${label}-${result.to}.result.json`), record);
  if (args.navigator && args.navigator !== true) {
    state.recordBuild(path.resolve(args.navigator), { how: 'navigator-flow', flowId: flow.id, fromVersion: String(result.from), toVersion: String(result.to), rollbackConfig: path.relative(path.resolve(args.navigator), rollbackFile).replace(/\\/g, '/'), changes: record.changes });
    console.log('recorded in compass.json builds');
  }
  if (!match) process.exitCode = 2;
}

(async () => {
  if (cmd === 'show') { printSummary(nav.summarize(readJson(path.resolve(need('config'))))); const { errors, warnings } = nav.check(readJson(path.resolve(args.config))); for (const w of warnings) console.log(`  warn  ${w}`); for (const e of errors) console.log(`  error ${e}`); return; }
  if (cmd === 'patch') return patch();
  if (!['read', 'pins', 'publish', 'rollback'].includes(cmd)) {
    console.error('usage: node navigator-flow.js <read|show|pins|patch|publish|rollback> ...  (see the header of this file)');
    process.exitCode = 1;
    return;
  }
  const { client } = makeClient(args);
  if (cmd === 'read') return read(client);
  if (cmd === 'pins') return pins(client);
  return publish(client, cmd);
})().catch((e) => {
  console.error(`navigator-flow ${cmd || ''}: ${describeError(e)}`);
  process.exitCode = 1;
});
