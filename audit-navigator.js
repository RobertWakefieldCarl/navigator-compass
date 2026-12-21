#!/usr/bin/env node
'use strict';

// Post-build and diagnose audit of a Navigator. Reads the published configuration (or a saved
// one, offline) and reports every failure a real run hit: a greeting that asks a second question,
// silent retries, unwired branches, caller words that never reach the assistant, speak-only intents
// that promise a person and hang up, AVA pins left behind by tuning, unpublished saves, nested
// Navigators, escalation that ends the call, and emergency and crisis numbers that do not match
// the run's safety decision.
//
//   node audit-navigator.js --config <file> [--safety relevant|none]          offline, configuration only
//   node audit-navigator.js --flow <id|name> [--deep] [--navigator <dir>] [--safety relevant|none] [--out <file>]
//
// --deep also exports each destination bot flow and the inbound call flow (YAML) to check the
// wrapper's caller_request binding and Transfer to ACD. --navigator reads compass.json for routed
// AVAs and the escalation and safety decisions, and writes the report to <dir>/audit/. Exit code 1
// when any check fails. Fixes that need no wording are written as an ops file for navigator-flow.js
// patch.
//
// Emergency and crisis numbers (911, 988) belong only where a caller's health or safety can be in
// question (design-build Step 3b, compass.json safety). Where it can, every routed AVA's Guardrails
// message must give the crisis line; where it cannot, any 911 or 988 in a Guardrails message or a
// Navigator line is flagged. --safety overrides compass.json; with neither, numbers are not checked.

const fs = require('fs');
const path = require('path');
const { describeError, makeClient, pageAll, parseArgs, readJson, slugify, writeJson } = require('./gc.js');
const architect = require('./architect.js');
const nav = require('./navigator-config.js');
const compassState = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
const findings = [];
const add = (severity, id, message, fix) => findings.push({ severity, id, message, fix: fix || null });
const suggestedOps = [];

const US_EMERGENCY = ['911'];
const US_CRISIS = ['988'];
const numberPattern = (n) => new RegExp(`(^|\\D)${String(n).replace(/\D/g, '').split('').join('[\\s.-]?')}(?!\\d)`);
const mentions = (text, numbers) => numbers.filter((n) => text && numberPattern(n).test(text));

// relevant is true, false, or null when the run has not decided.
function safetyPolicy(compass) {
  const rec = (compass && compass.safety) || {};
  const flag = args.safety && args.safety !== true ? String(args.safety).toLowerCase() : null;
  if (flag && !['relevant', 'none'].includes(flag)) throw new Error('--safety takes relevant or none');
  const relevant = flag ? flag === 'relevant' : typeof rec.relevant === 'boolean' ? rec.relevant : null;
  const emergency = Array.isArray(rec.emergencyNumbers) ? rec.emergencyNumbers : US_EMERGENCY;
  const crisis = Array.isArray(rec.crisisNumbers) ? rec.crisisNumbers : US_CRISIS;
  return { relevant, emergency, crisis, any: [...new Set([...US_EMERGENCY, ...US_CRISIS, ...emergency, ...crisis])] };
}

function configChecks(config, compass, safety) {
  const s = nav.summarize(config);
  const v = nav.view(config);
  const { errors, warnings } = nav.check(config);
  for (const e of errors) add('fail', 'structure', e, 'Inspect the configuration before publishing anything built from it.');
  for (const w of warnings) add('warn', 'structure', w);

  if (s.greeting && s.greeting.asksQuestion) {
    add('warn', 'greeting-question', `The greeting asks a question ("${s.greeting.text}"), then the Agentic Ask for Intent asks its own, so callers hear two questions and often answer the first one.`, 'navigator-flow.js op: { "op": "greeting", "text": "<a statement>" } or { "op": "greeting", "remove": true }');
  }
  if (!s.apologies) add('warn', 'apologies', 'User input settings were never saved in this configuration, so no-input and no-match retries are silent.', 'Open Settings > User Input in Architect once, save and publish; then use the apologies op.');
  else if (!s.apologies.noInput.length || !s.apologies.noMatch.length) {
    add('warn', 'apologies', `Retries are silent: ${s.apologies.noInput.length} no-input and ${s.apologies.noMatch.length} no-match apologies, with up to ${s.apologies.noInputsMax ?? '?'} no-input retries.`, 'navigator-flow.js op: { "op": "apologies", "noInput": [...], "noMatch": [...] }');
  }

  const unwiredSpecial = s.paths.filter((p) => !p.next && p.kind !== 'intent');
  const unwiredIntents = s.paths.filter((p) => !p.next && p.kind === 'intent');
  if (unwiredIntents.length) add('fail', 'unwired-intent', `Intents with no destination: ${unwiredIntents.map((p) => p.label).join(', ')}.`, 'Route or wire them before callers reach them.');
  if (unwiredSpecial.length) {
    add('fail', 'unwired', `Branches with nothing on them, so the call simply ends: ${unwiredSpecial.map((p) => `${p.label} (${p.kind})`).join(', ')}.`, 'Wire Failure and Timeout to Navigator Error, and the category catch-all to a general assistant or wrapper.');
    const wire = {};
    if (v.errorSay) for (const p of unwiredSpecial) if (p.kind === 'special') wire[{ __FAILURE__: 'failure', __TIMEOUT__: 'timeout', __MAX_NO_INPUTS__: 'maxNoInputs', __MAX_NO_MATCHES__: 'maxNoMatches' }[p.outputId]] = 'error';
    if (Object.keys(wire).length) suggestedOps.push({ op: 'wire', ...wire });
  }

  const routed = s.routes.filter((r) => r.type === 'botflow' || r.type === 'ava');
  const withoutWords = routed.filter((r) => !r.callerWords);
  const viaCca = !!(config.manifest && config.manifest.conversationCustomAttributeSchema);
  if (withoutWords.length) {
    const msg = `${withoutWords.length} of ${routed.length} routed intents do not pass the caller's words (Session.LastCollectionUtterance) to the destination.`;
    if (viaCca) add('info', 'caller-words', `${msg} The flow writes a conversation schema, so caller_request can still arrive through custom conversation attributes; confirm with a start-context smoke turn.`);
    else {
      add('warn', 'caller-words', `${msg} The assistant will ask the caller to repeat what they just said.`, 'diagnose.md, lost utterance: navigator-flow.js callerWords op (Link 1), wire-caller-request.js on wrappers (Link 2), bind-start-context.js (Link 3).');
      suggestedOps.push({ op: 'callerWords' });
    }
  }

  const promisers = s.routes.filter((r) => r.type === 'speak' && r.promisesPerson && r.then === 'ExitBotFlowAction');
  if (promisers.length) {
    add('fail', 'speak-promises-person', `${promisers.length} speak-only intent${promisers.length === 1 ? '' : 's'} promise a person and then end the bot flow: ${promisers.slice(0, 5).map((r) => `${r.intent} ("${r.text.slice(0, 90)}")`).join('; ')}${promisers.length > 5 ? '; ...' : ''}. Unless the inbound call flow transfers, the caller is disconnected.`, 'Route them to a wrapper with Transfer to ACD (route op), or reword them to give a number or website.');
  }
  const nested = s.botFlows.filter((f) => /navigator/i.test(f.name));
  if (nested.length) add('warn', 'nested-navigator', `Calls another Navigator: ${nested.map((f) => f.name).join(', ')}. A caller classified here is classified again there, often for a different brand.`, 'Route those intents to this Navigator\'s own assistants.');
  const oos = s.routes.filter((r) => r.type === 'botflow' && r.outOfService);
  if (oos.length) add('fail', 'out-of-service', `Destination flows marked out of service: ${[...new Set(oos.map((r) => r.flowName))].join(', ')}.`);

  const maxNoMatches = s.paths.find((p) => p.outputId === '__MAX_NO_MATCHES__');
  if (maxNoMatches && maxNoMatches.next && maxNoMatches.next.name === 'Navigator Error' && !s.kbFallback) {
    add('info', 'kb-fallback', 'Max No Matches ends with Navigator Error. A knowledge lookup on the caller\'s last words can answer instead (design-build.md, knowledge fallback).');
  }
  const directEnds = s.routes.filter((r) => r.type === 'ava' && r.afterSuccess === 'ExitBotFlowAction');
  const decision = compass && compass.escalation && compass.escalation.decision;
  if (directEnds.length && decision !== 'accept-disconnect') {
    add('warn', 'escalation-direct', `${directEnds.length} intent${directEnds.length === 1 ? '' : 's'} call an AVA directly and then exit. When that AVA escalates, the call returns to the inbound call flow, which by default disconnects.`, 'Decide escalation (design-build.md Step 3a): wrappers with Transfer to ACD, a transfer in the inbound flow, or record accept-disconnect.');
  }

  if (safety.relevant === false) {
    const lines = [
      ...(s.greeting && s.greeting.text ? [{ where: 'greeting', text: s.greeting.text }] : []),
      ...s.routes.filter((r) => r.type === 'speak' && r.text).map((r) => ({ where: r.intent, text: r.text })),
    ];
    const hits = lines.filter((l) => mentions(l.text, safety.any).length);
    if (hits.length) add('warn', 'safety-numbers', `The run recorded that callers' health or safety is not in question, but the Navigator says ${[...new Set(hits.flatMap((h) => mentions(h.text, safety.any)))].join(' or ')}: ${hits.slice(0, 4).map((h) => `${h.where} ("${h.text.slice(0, 80)}")`).join('; ')}.`, 'Reword those lines without emergency or crisis numbers, or record safety as relevant if it is (design-build.md Step 3b).');
  }
  return s;
}

async function avaById(client, cache, id) {
  if (!cache.has(id)) {
    const { body: agent } = await client.request('GET', `/api/v2/agentic/virtualagents/${id}`);
    const ref = agent.latestProductionReadyVersion || agent.latestPublishedVersion;
    let version = null;
    if (ref) version = (await client.request('GET', `/api/v2/agentic/virtualagents/${id}/versions/${ref.version}`)).body;
    cache.set(id, { agent, version });
  }
  return cache.get(id);
}

// Whether what the caller said can reach this AVA: a caller_request Start Context property bound to
// the conversation schema arrives on its own; one bound only to the request needs the words passed in.
function startContextCheck(name, version, wordsPassed) {
  const types = (version && version.definition && version.definition.types) || [];
  const input = types.find((t) => t.name === 'InputData');
  const props = (input && input.properties) || [];
  const cca = (p) => (p.targets || []).find((t) => t.type === 'CustomConversationAttributes' && t.target);
  const p = props.find((x) => x.name === 'caller_request' || (cca(x) && cca(x).target.name === 'caller_request'));
  if (!p) {
    add('warn', 'start-context', `${name} ${version ? version.version : ''}: no caller_request in Start Context, so it cannot receive what the caller already told the Navigator and will ask again.`, 'bind-start-context.js (adding to a ProductionReady AVA is allowed; Start Context is append-only), then repin any direct route.');
  } else if (!cca(p) && wordsPassed === false) {
    add('warn', 'start-context', `${name}: caller_request is bound only to the request, and nothing passes the caller's words to it on this route.`, 'diagnose.md, lost utterance, Links 1 and 2.');
  }
}

function guardrailCheck(name, version, safety) {
  if (safety.relevant === null) return;
  const events = (version && version.definition && version.definition.events) || [];
  const g = events.find((e) => e.type === 'Guardrails');
  if (!g) return add('warn', 'guardrail-message', `${name}: no Guardrails event message found on ${version ? version.version : 'any published version'}, so a caller who trips the built-in Harmful guardrail hears the platform default.`, 'routed-avas.md, the guardrail turn.');
  const messages = [
    { label: 'Guardrails message', text: g.message },
    { label: 'threshold message', text: g.violationThresholdCrossedMessage },
  ].filter((m) => m.text);
  if (safety.relevant) {
    if (!safety.crisis.length) return;
    const missing = messages.filter((m) => !mentions(m.text, safety.crisis).length);
    if (missing.length) add('fail', 'guardrail-crisis', `${name} ${version.version}: the ${missing.map((m) => m.label).join(' and ')} a caller in crisis can hear ${missing.length === 1 ? 'does' : 'do'} not give the crisis line (${safety.crisis.join(' or ')}): "${String(missing[0].text).slice(0, 120)}".`, 'routed-avas.md, the guardrail turn: put the crisis line in the Guardrails message and the threshold message.');
  } else {
    const hits = messages.map((m) => ({ ...m, named: mentions(m.text, safety.any) })).filter((m) => m.named.length);
    if (hits.length) add('warn', 'safety-numbers', `${name} ${version.version}: ${hits.map((m) => `the ${m.label} gives ${m.named.join(' and ')}`).join('; ')}, but the run recorded that callers' health or safety is not in question.`, 'routed-avas.md, the guardrail turn: use the message that offers a person, or record safety as relevant if it is (design-build.md Step 3b).');
  }
}

async function liveChecks(client, flow, version, config, s, compass, safety) {
  try {
    const latest = await architect.latestConfig(client, flow.id);
    if (JSON.stringify(nav.summarize(latest).paths) !== JSON.stringify(s.paths) || JSON.stringify(nav.summarize(latest).greeting) !== JSON.stringify(s.greeting)) {
      add('warn', 'unpublished-save', `The latest saved version differs from published ${version}: someone saved in Architect without publishing. A publish from Architect would ship those edits too.`, 'navigator-flow.js read saves both; compare them before publishing.');
    }
  } catch (e) {
    add('info', 'unpublished-save', `Could not read the latest saved configuration (${describeError(e)}).`);
  }

  const cache = new Map();
  const repin = {};
  for (const a of s.directAvas) {
    const { agent, version: v } = await avaById(client, cache, a.id);
    const latest = agent.latestProductionReadyVersion && String(agent.latestProductionReadyVersion.version);
    if (latest && latest !== String(a.version)) {
      add('fail', 'pin-behind', `${a.name} is pinned at ${a.version}, but ${latest} is the latest ProductionReady version, so callers do not get the tuned assistant.`, 'routed-avas.md, repinning: navigator-flow.js pins then patch and publish.');
      repin[a.id] = latest;
    }
    guardrailCheck(a.name, v, safety);
    startContextCheck(a.name, v, s.routes.some((r) => r.avaId === a.id && r.callerWords));
  }
  if (Object.keys(repin).length) suggestedOps.push({ op: 'repin', avas: repin });

  for (const f of s.botFlows) {
    try {
      const dest = await architect.getFlow(client, f.id);
      if (!dest.publishedVersion) add('fail', 'destination-unpublished', `${f.name} has no published version; callers routed there get an error.`);
    } catch (e) {
      add('fail', 'destination-missing', `${f.name} (${f.id}) could not be read: ${describeError(e)}.`);
    }
  }

  const inbound = (await architect.consumers(client, flow.id, 'BOTFLOW').catch(() => [])).filter((c) => c.type === 'INBOUNDCALLFLOW');
  if (!inbound.length) add('warn', 'no-inbound', 'No inbound call flow calls this Navigator, so no phone number can reach it.');

  const avaNames = new Map();
  const extraAvaIds = new Set([...(compass && compass.destinations ? compass.destinations.map((d) => d.ava || (d.kind === 'ava' ? d.id : null)) : []), ...((compass && compass.routedAvas) || []).map((r) => r.id)].filter(Boolean));
  const wordsTo = new Map();
  if (args.deep) {
    for (const f of s.botFlows) {
      let yaml;
      try { yaml = await architect.exportFlowYaml(client, f.id); } catch (e) {
        if (await architect.isNavigatorFlow(client, f.id)) {
          if (!findings.some((x) => x.id === 'nested-navigator' && x.message.includes(f.name))) add('warn', 'nested-navigator', `${f.name} is itself a Navigator, so a caller routed there is classified a second time.`, 'Route those intents to this Navigator\'s own wrappers.');
        } else add('warn', 'wrapper', `${f.name}: could not export (${describeError(e)}).`);
        continue;
      }
      const passesWords = s.routes.some((r) => r.type === 'botflow' && r.flowId === f.id && r.callerWords);
      const hasTransfer = /\btransferToAcd:/.test(yaml);
      const bound = /caller_request:\s*\n\s*exp: Flow\.CallerRequest/.test(yaml);
      const declared = /name: Flow\.CallerRequest\s*\n\s*initialValue:\s*\n\s*noValue: true\s*\n\s*isInput: true/.test(yaml);
      if (!hasTransfer) add('warn', 'wrapper-no-transfer', `${f.name} has no Transfer to ACD, so an escalation from it ends the call.`);
      if (passesWords && !(bound && declared)) add('fail', 'wrapper-caller-request', `${f.name}: the Navigator passes Flow.CallerRequest but the flow ${declared ? 'does not bind it to the AVA\'s caller_request' : 'does not declare it as an input'}.`, `wire-caller-request.js --flows "${f.name}" --apply`);
      const m = yaml.match(/agenticVirtualAgent:\s*\n\s+(.+?):\s*\n\s+ver_(\w+)/);
      if (m) {
        const name = m[1].trim().replace(/^["']|["']$/g, '');
        avaNames.set(name, f.name);
        wordsTo.set(name, passesWords && bound && declared);
      }
    }
    if (avaNames.size) {
      const allAvas = await pageAll(client, '/api/v2/agentic/virtualagents', {}, { pageSize: 100 }).catch(() => []);
      for (const [name, wrapper] of avaNames) {
        const hit = allAvas.find((x) => x.name === name);
        if (hit) { extraAvaIds.add(hit.id); wordsTo.set(hit.id, wordsTo.get(name)); }
        else add('warn', 'wrapper', `${wrapper} calls an AVA named "${name}", which was not found.`);
      }
    }
    for (const c of inbound) {
      try {
        const yaml = await architect.exportFlowYaml(client, c.id);
        if (!/\btransferToAcd:/.test(yaml)) {
          const wrappersTransfer = !findings.some((x) => x.id === 'wrapper-no-transfer') && s.botFlows.length && !s.directAvas.length;
          add(wrappersTransfer ? 'info' : 'warn', 'inbound-no-transfer', `${c.name} never transfers to a queue; after the Navigator returns it disconnects.${wrappersTransfer ? ' Every destination is a wrapper with its own transfer, so that is expected.' : ''}`);
        }
      } catch (e) {
        add('info', 'inbound', `${c.name}: could not export (${describeError(e)}).`);
      }
    }
  }
  for (const id of extraAvaIds) {
    if (s.directAvas.some((a) => a.id === id)) continue;
    try {
      const { agent, version: v } = await avaById(client, cache, id);
      guardrailCheck(agent.name, v, safety);
      startContextCheck(agent.name, v, wordsTo.has(id) ? wordsTo.get(id) : undefined);
    } catch (e) {
      add('warn', 'ava-unreadable', `AVA ${id} could not be read: ${describeError(e)}.`);
    }
  }
  return { inbound };
}

(async () => {
  let config;
  let flow = null;
  let version = null;
  let compass = null;
  if (args.navigator && args.navigator !== true) compass = compassState.load(path.resolve(args.navigator)).compass;
  if (args.config && args.config !== true) config = readJson(path.resolve(args.config));
  let client = null;
  if (!config) {
    if (!args.flow || args.flow === true) {
      const id = compass && compass.flowIds && compass.flowIds.botFlowId;
      if (!id) throw new Error('usage: node audit-navigator.js --flow <id|name> [--deep] [--navigator <dir>] | --config <file>');
      args.flow = id;
    }
    ({ client } = makeClient(args));
    flow = await architect.resolveFlow(client, args.flow, 'BOT');
    ({ version, config } = await architect.publishedConfig(client, flow.id));
  }
  const safety = safetyPolicy(compass);
  if (safety.relevant === null) add('info', 'safety-undecided', 'Emergency and crisis numbers were not checked: the run has not recorded whether callers\' health or safety can be in question.', 'Decide it (design-build.md Step 3b) and record safety in compass.json, or pass --safety relevant|none.');
  const s = configChecks(config, compass, safety);
  let live = {};
  if (client) live = await liveChecks(client, flow, version, config, s, compass, safety);

  const order = { fail: 0, warn: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const counts = { fail: 0, warn: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;
  console.log(`${config.name}${version ? ` (published ${version})` : ''}: ${counts.fail} fail, ${counts.warn} warn, ${counts.info} info${live.inbound && live.inbound.length ? ` · inbound: ${live.inbound.map((c) => c.name).join(', ')}` : ''}`);
  for (const f of findings) {
    console.log(`\n[${f.severity.toUpperCase()}] ${f.id}: ${f.message}`);
    if (f.fix) console.log(`   fix: ${f.fix}`);
  }
  if (!findings.length) console.log('no findings');

  const report = { navigator: config.name, flowId: flow && flow.id, publishedVersion: version, auditedAt: new Date().toISOString(), deep: !!args.deep, safety: { relevant: safety.relevant, emergencyNumbers: safety.relevant ? safety.emergency : [], crisisNumbers: safety.relevant ? safety.crisis : [] }, counts, findings, suggestedOps };
  let out = args.out && args.out !== true ? path.resolve(args.out) : null;
  if (!out && args.navigator && args.navigator !== true) out = path.join(path.resolve(args.navigator), 'audit', `${slugify(config.name)}${version ? `.v${version}` : ''}.audit.json`);
  if (out) {
    writeJson(out, report);
    console.log(`\nreport: ${out}`);
    if (suggestedOps.length) {
      const opsFile = out.replace(/\.audit\.json$|\.json$/, '.fix-ops.json');
      writeJson(opsFile, suggestedOps);
      console.log(`fixes that need no wording: ${opsFile} (review, then navigator-flow.js patch --ops)`);
    }
  } else if (suggestedOps.length) {
    console.log(`\nfixes that need no wording (pass --out to save as an ops file): ${JSON.stringify(suggestedOps)}`);
  }
  if (counts.fail) process.exitCode = 1;
})().catch((e) => {
  console.error(`audit-navigator: ${describeError(e)}`);
  process.exitCode = 1;
});
