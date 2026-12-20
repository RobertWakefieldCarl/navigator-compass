#!/usr/bin/env node
'use strict';

// Link 2 of the lost-utterance chain (diagnose.md): give each wrapper bot flow a Flow.CallerRequest
// input and bind its AVA's caller_request Start Context to it, so the words the caller gave the
// Navigator reach the assistant. ava-bot-flow-builder cannot declare flow inputs, so this runs
// after every wrapper apply; re-running apply drops the binding.
//
//   node wire-caller-request.js --flows "<id|name>,<id|name>" [--out <dir>] [--apply]
//   node wire-caller-request.js --from-navigator <id|name> [--out <dir>] [--apply]   every bot flow it calls
//   node wire-caller-request.js --flows "..." --verify                                check only
//
// Dry run by default: exports each flow, writes <slug>.yaml and <slug>.patched.yaml to --out
// (default ./wrappers-yaml). --apply imports the patched YAML (the import job saves and publishes
// a new version) and re-exports to verify. The AVA must already have caller_request in Start
// Context (bind-start-context.js); the AVA call binds it with exp, because a direct variable
// binding is rejected (CanBeVariable:false).

const fs = require('fs');
const path = require('path');
const { describeError, makeClient, parseArgs, slugify } = require('./gc.js');
const architect = require('./architect.js');
const nav = require('./navigator-config.js');

const VAR = 'Flow.CallerRequest';
const args = parseArgs(process.argv.slice(2));
const outDir = path.resolve(args.out && args.out !== true ? args.out : 'wrappers-yaml');

function inspect(yaml) {
  return {
    declared: new RegExp(`name: ${VAR.replace('.', '\\.')}\\s*\\n\\s*initialValue:\\s*\\n\\s*noValue: true\\s*\\n\\s*isInput: true`).test(yaml),
    bound: new RegExp(`caller_request:\\s*\\n\\s*exp: ${VAR.replace('.', '\\.')}`).test(yaml),
    avaCall: /callAgenticVirtualAgent:/.test(yaml),
    transfer: /\btransferToAcd:/.test(yaml),
  };
}

function patch(yaml) {
  const changes = [];
  let out = yaml;
  if (!/callAgenticVirtualAgent:/.test(out)) throw new Error('no Call Agentic Virtual Agent action; this is not an AVA wrapper');
  if (!out.includes(`name: ${VAR}`)) {
    const before = out;
    out = out.replace(/^(\s*variables:\n)/m, `$1    - stringVariable:\n        name: ${VAR}\n        initialValue:\n          noValue: true\n        isInput: true\n        isOutput: false\n`);
    if (out === before) throw new Error('no variables: block to extend');
    changes.push(`declared ${VAR} as an input`);
  }
  const unset = /^([ ]+)caller_request:\n[ ]+noValue: true$/m;
  if (unset.test(out)) {
    out = out.replace(unset, (_m, indent) => `${indent}caller_request:\n${indent}  exp: ${VAR}`);
    changes.push(`bound caller_request to ${VAR}`);
  } else if (!out.includes(`exp: ${VAR}`)) {
    throw new Error("the AVA call has no caller_request input. Add caller_request to the AVA's Start Context first (bind-start-context.js; allowed on a ProductionReady AVA), then rerun");
  }
  return { out, changes };
}

// With --from-navigator, how each wrapper is reached: whether the Navigator passes the caller's
// words to it, and whether the Navigator writes a conversation schema (caller_request can then
// arrive through custom attributes with no flow input at all).
const reach = new Map();

async function targets(client) {
  if (args['from-navigator'] && args['from-navigator'] !== true) {
    const navFlow = await architect.resolveFlow(client, args['from-navigator'], 'BOT');
    const { config } = await architect.publishedConfig(client, navFlow.id);
    const s = nav.summarize(config);
    const flows = s.botFlows;
    if (!flows.length) throw new Error(`${navFlow.name} calls no bot flows; direct AVA routes take caller words through the callerWords op of navigator-flow.js`);
    const viaCca = !!(config.manifest && config.manifest.conversationCustomAttributeSchema);
    for (const f of flows) {
      reach.set(f.id, { viaCca, passesWords: s.routes.some((r) => r.type === 'botflow' && r.flowId === f.id && r.callerWords) });
    }
    return Promise.all(flows.map((f) => architect.getFlow(client, f.id)));
  }
  if (!args.flows || args.flows === true) throw new Error('pass --flows "<id|name>,..." or --from-navigator <id|name>');
  return Promise.all(String(args.flows).split(',').map((s) => s.trim()).filter(Boolean).map((s) => architect.resolveFlow(client, s, 'BOT')));
}

(async () => {
  const { client } = makeClient(args);
  const flows = await targets(client);
  if (!args.verify) console.log(args.apply ? '*** applying: each changed flow is imported and published ***\n' : 'dry run (pass --apply to import and publish)\n');
  let failed = 0;
  for (const flow of flows) {
    try {
      const yaml = await architect.exportFlowYaml(client, flow.id);
      const now = inspect(yaml);
      if (args.verify) {
        const wired = now.declared && now.bound;
        const r = reach.get(flow.id);
        let note = '';
        if (!wired && r && r.viaCca && !r.passesWords) note = '  (not wired; the Navigator passes no words here and writes a conversation schema, so caller_request can arrive through custom attributes: confirm with a start-context smoke turn)';
        else if (!wired) { failed += 1; note = '  << not wired'; }
        else if (r && !r.passesWords) note = '  (wired, but the Navigator does not pass Flow.CallerRequest here: navigator-flow.js callerWords op)';
        console.log(`${flow.name}: published ${flow.publishedVersion ? flow.publishedVersion.id : 'never'} · input declared ${now.declared} · caller_request bound ${now.bound} · Transfer to ACD ${now.transfer}${note}`);
        continue;
      }
      const { out, changes } = patch(yaml);
      if (!changes.length) { console.log(`${flow.name}: already wired`); continue; }
      fs.mkdirSync(outDir, { recursive: true });
      const base = path.join(outDir, slugify(flow.name));
      fs.writeFileSync(`${base}.yaml`, yaml);
      fs.writeFileSync(`${base}.patched.yaml`, out);
      console.log(`${flow.name}: ${changes.join('; ')} (${path.basename(base)}.patched.yaml)`);
      if (!args.apply) continue;
      const res = await architect.importFlowYaml(client, out);
      console.log(`  import ${res.status}${res.flowId ? ` (${res.flowId})` : ''}`);
      for (const m of res.messages.slice(0, 8)) console.log(`    ${m}`);
      if (res.status !== 'Success') { failed += 1; continue; }
      const after = inspect(await architect.exportFlowYaml(client, flow.id));
      const ok = after.declared && after.bound;
      if (!ok) failed += 1;
      console.log(`  verified: input declared ${after.declared}, caller_request bound ${after.bound}`);
    } catch (e) {
      failed += 1;
      if (/export finished as Failure/.test(e.message) && await architect.isNavigatorFlow(client, flow.id)) {
        console.log(`${flow.name}: is itself a Navigator (Navigators cannot be exported or wired). A caller routed there is classified a second time; route those intents to this Navigator's own wrappers instead`);
      } else console.log(`${flow.name}: FAILED ${describeError(e).slice(0, 300)}`);
    }
  }
  if (failed) process.exitCode = 1;
})().catch((e) => {
  console.error(`wire-caller-request: ${describeError(e)}`);
  process.exitCode = 1;
});
