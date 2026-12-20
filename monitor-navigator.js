#!/usr/bin/env node
'use strict';

// What real calls did inside a Navigator: how each session ended, which intents were picked, what
// callers said that matched nothing, and, with --wrappers, whether the routed wrapper flows then
// ran for the same conversation and how their AVAs ended. Read-only analytics.
//
//   node monitor-navigator.js --navigator <dir> | --flow <id|name>
//                             [--days 7 | --from <ISO> --to <ISO>] [--wrappers] [--max-pages 40] [--out <dir>]
//
// Writes report.json, sessions.json and unmatched.json (caller phrasings to feed interrogate.md)
// to <dir>/monitor/<date>/ or --out, and records modes.monitor in compass.json.

const path = require('path');
const { describeError, makeClient, pageAll, parseArgs, writeJson } = require('./gc.js');
const architect = require('./architect.js');
const nav = require('./navigator-config.js');
const compassState = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
const MAX_PAGES = Number(args['max-pages'] || 40);
const ASK = 'AgenticAskForIntentAction';
const SUCCESS = /^Success/;
const NO_MATCH = /^NoMatch/;
const NO_INPUT = /^NoInput/;
const DISAMBIGUATION = 'DisambiguationRequired';

function interval() {
  const to = args.to && args.to !== true ? new Date(args.to) : new Date();
  const from = args.from && args.from !== true ? new Date(args.from) : new Date(to.getTime() - Number(args.days || 7) * 864e5);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw new Error('--from/--to must be ISO dates with --from before --to');
  return `${from.toISOString()}/${to.toISOString()}`;
}

async function turns(client, flowId, iv) {
  const [from, to] = iv.split('/');
  const list = await pageAll(client, `/api/v2/analytics/botflows/${flowId}/reportingturns`, { interval: iv }, { pageSize: 50, cap: MAX_PAGES });
  return list.filter((t) => !t.dateCreated || (t.dateCreated >= from && t.dateCreated < to));
}

function sessionsOf(list) {
  const by = new Map();
  for (const t of list) {
    if (!by.has(t.sessionId)) by.set(t.sessionId, []);
    by.get(t.sessionId).push(t);
  }
  return [...by.entries()].map(([id, ts]) => {
    ts.sort((a, b) => String(a.dateCreated).localeCompare(String(b.dateCreated)));
    const asks = ts.filter((t) => !t.askAction || t.askAction.actionType === ASK);
    const results = asks.map((t) => t.askActionResult).filter(Boolean);
    const said = asks.map((t) => String(t.userInput || '').trim()).filter(Boolean);
    const hit = asks.find((t) => t.intent && SUCCESS.test(t.askActionResult || ''));
    const endTurn = [...ts].reverse().find((t) => t.sessionEndDetails);
    const end = endTurn ? endTurn.sessionEndDetails : null;
    let outcome;
    if (hit) outcome = 'routed';
    else if (results.includes('AgentRequestedByUser')) outcome = 'agentRequested';
    else if (results.includes('Error') || (end && /^Error/.test(end.reason || ''))) outcome = 'error';
    else if (!said.length && results.some((r) => NO_INPUT.test(r))) outcome = 'silent';
    else if (results.length && NO_MATCH.test(results[results.length - 1])) outcome = 'noMatch';
    else if (!end) outcome = 'hungUp';
    else outcome = 'other';
    const avaTurns = ts.filter((t) => t.askAction && t.askAction.actionType === 'CallAgenticVirtualAgentAction');
    return {
      sessionId: id,
      conversationId: (ts.find((t) => t.conversation) || {}).conversation?.id || null,
      at: ts[0].dateCreated,
      channel: (((ts[0].botFlowInvocationEvents || [])[0] || {}).flow || {}).type || null,
      outcome,
      intent: hit ? hit.intent.name : null,
      disambiguated: results.includes(DISAMBIGUATION),
      noInputs: results.filter((r) => NO_INPUT.test(r)).length,
      noMatches: results.filter((r) => NO_MATCH.test(r)).length,
      said,
      unmatched: asks.filter((t) => String(t.userInput || '').trim() && (NO_MATCH.test(t.askActionResult || '') || t.askActionResult === DISAMBIGUATION)).map((t) => ({ utterance: t.userInput.trim(), result: t.askActionResult })),
      end: end ? `${end.type}${end.reason ? ` ${end.reason}` : ''}` : null,
      ava: avaTurns.length ? { name: avaTurns[0].askAction.agentDetails?.agentName || avaTurns[0].askAction.actionName, turns: avaTurns.length, toolCalls: avaTurns.reduce((n, t) => n + (t.toolCalls || []).length, 0), guardrailEvents: avaTurns.reduce((n, t) => n + (t.guardrailEvents || []).length, 0) } : null,
    };
  });
}

const count = (list, key) => list.reduce((m, x) => { const k = typeof key === 'function' ? key(x) : x[key]; m[k] = (m[k] || 0) + 1; return m; }, {});
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');

(async () => {
  const { client } = makeClient(args);
  const navDir = args.navigator && args.navigator !== true ? path.resolve(args.navigator) : null;
  let flowRef = args.flow && args.flow !== true ? args.flow : null;
  if (!flowRef && navDir) flowRef = (compassState.load(navDir).compass.flowIds || {}).botFlowId;
  if (!flowRef) throw new Error('pass --flow <id|name> or --navigator <dir> with flowIds.botFlowId in compass.json');
  const flow = await architect.resolveFlow(client, flowRef, 'bot');
  const iv = interval();
  let summary = null;
  try { summary = nav.summarize((await architect.publishedConfig(client, flow.id)).config); } catch (e) { console.log(`flow configuration not read (${describeError(e)}); intents without traffic will not be listed`); }

  const list = await turns(client, flow.id, iv);
  if (list.length >= MAX_PAGES * 50) console.log(`note: stopped at ${list.length} turns; narrow the interval or raise --max-pages`);
  const sessions = sessionsOf(list);
  const n = sessions.length;
  console.log(`${flow.name}  ${iv.replace('/', ' to ')}\n${list.length} turns in ${n} sessions${n ? ` (${Object.entries(count(sessions, (s) => s.channel || 'test or preview')).map(([k, v]) => `${v} ${k}`).join(', ')})` : ''}`);
  if (!n) {
    console.log('No sessions in this interval. A Navigator with no phone number attached, or one only tested in the preview, has none.');
  }

  const outcomes = count(sessions, 'outcome');
  const intents = {};
  for (const s of sessions.filter((x) => x.intent)) {
    const e = intents[s.intent] || (intents[s.intent] = { sessions: 0, disambiguated: 0, examples: [] });
    e.sessions += 1;
    if (s.disambiguated) e.disambiguated += 1;
    const said = s.said[s.said.length - 1];
    if (said && e.examples.length < 5 && !e.examples.includes(said)) e.examples.push(said);
  }
  const routes = summary ? summary.routes : [];
  const quiet = routes.filter((r) => !intents[r.intent]).map((r) => r.intent);
  const unmatched = sessions.flatMap((s) => s.unmatched.map((u) => ({ ...u, sessionId: s.sessionId, at: s.at, finalIntent: s.intent })));

  if (n) {
    console.log('\nHow sessions ended');
    const label = { routed: 'routed to an intent', agentRequested: 'asked for an agent', error: 'error', silent: 'caller never spoke', noMatch: 'matched nothing', hungUp: 'hung up while asked', other: 'other' };
    for (const [k, v] of Object.entries(outcomes).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(5)}  ${pct(v, n).padStart(4)}  ${label[k] || k}`);
    const ends = count(sessions.filter((s) => s.end), 'end');
    if (Object.keys(ends).length) console.log(`  end reasons: ${Object.entries(ends).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    console.log('\nIntents picked');
    for (const [name, e] of Object.entries(intents).sort((a, b) => b[1].sessions - a[1].sessions)) {
      const r = routes.find((x) => x.intent === name);
      console.log(`  ${String(e.sessions).padStart(5)}  ${name}${r ? `  -> ${r.type === 'speak' ? 'speaks and exits' : r.flowName || r.avaName || r.type}` : ''}${e.disambiguated ? `  (${e.disambiguated} after a clarifying question)` : ''}`);
      if (e.examples.length) console.log(`         "${e.examples.slice(0, 3).join('" | "')}"`);
    }
    if (quiet.length) console.log(`  no traffic: ${quiet.join(', ')}`);
    if (unmatched.length) {
      console.log(`\nCaller words that matched nothing or needed a clarifying question: ${unmatched.length}`);
      for (const u of unmatched.slice(0, 15)) console.log(`  "${u.utterance}"  ${u.result}${u.finalIntent ? ` -> ${u.finalIntent}` : ''}`);
    }
    const silent = outcomes.silent || 0;
    if (silent / n >= 0.3) console.log(`\nnote: ${pct(silent, n)} of sessions heard no speech at all. Look at the inbound call flow and the line before blaming the intents.`);
    const silentErrors = sessions.filter((s) => s.outcome === 'error' && !s.said.length && s.noInputs).length;
    if (silentErrors) console.log(`note: ${silentErrors} error session${silentErrors === 1 ? '' : 's'} came after repeated silence, which is what an unwired Max No Inputs path does; audit-navigator.js shows the wiring.`);
  }

  const wrappers = [];
  if (args.wrappers && summary) {
    const byConv = new Map(sessions.filter((s) => s.conversationId).map((s) => [s.conversationId, s]));
    for (const bf of summary.botFlows) {
      const wt = await turns(client, bf.id, iv).catch((e) => { console.log(`  ${bf.name}: ${describeError(e)}`); return []; });
      const ws = sessionsOf(wt);
      const intentsTo = routes.filter((r) => r.flowId === bf.id).map((r) => r.intent);
      const routedHere = sessions.filter((s) => intentsTo.includes(s.intent));
      const joined = routedHere.filter((s) => s.conversationId && ws.some((w) => w.conversationId === s.conversationId));
      const stray = ws.filter((w) => w.conversationId && byConv.has(w.conversationId) && !intentsTo.includes(byConv.get(w.conversationId).intent));
      wrappers.push({
        flowId: bf.id, name: bf.name, intents: intentsTo, routedSessions: routedHere.length, wrapperSessions: ws.length,
        reachedWrapper: joined.length, routedWithoutConversationId: routedHere.filter((s) => !s.conversationId).length, fromOtherIntents: stray.length,
        ends: count(ws.filter((w) => w.end), 'end'), avaToolCalls: ws.reduce((m, w) => m + (w.ava ? w.ava.toolCalls : 0), 0), guardrailEvents: ws.reduce((m, w) => m + (w.ava ? w.ava.guardrailEvents : 0), 0),
      });
    }
    if (wrappers.length) {
      console.log('\nWrapper flows (joined on conversation id)');
      for (const w of wrappers) {
        console.log(`  ${w.name}: ${w.routedSessions} routed here, ${w.reachedWrapper} seen in the wrapper, ${w.wrapperSessions} wrapper sessions in all${w.fromOtherIntents ? `, ${w.fromOtherIntents} from other intents` : ''}`);
        if (Object.keys(w.ends).length) console.log(`    ends: ${Object.entries(w.ends).map(([k, v]) => `${k} ${v}`).join(', ')}; tool calls ${w.avaToolCalls}; guardrail events ${w.guardrailEvents}`);
      }
      if (wrappers.some((w) => w.routedWithoutConversationId)) console.log('  Sessions without a conversation id (preview and test chats) cannot be joined.');
    }
  }
  const direct = sessions.filter((s) => s.ava);
  if (direct.length) {
    console.log('\nAVAs called directly by the Navigator');
    for (const [name, k] of Object.entries(count(direct, (s) => s.ava.name))) console.log(`  ${String(k).padStart(5)}  ${name}`);
  }

  const day = new Date().toISOString().slice(0, 10);
  const out = args.out && args.out !== true ? path.resolve(args.out) : navDir ? path.join(navDir, 'monitor', day) : path.resolve(`monitor-${day}`);
  const report = { flow: { id: flow.id, name: flow.name, publishedVersion: flow.publishedVersion && flow.publishedVersion.id }, interval: iv, turns: list.length, sessions: n, outcomes, intents, noTraffic: quiet, unmatched: unmatched.length, wrappers, directAvas: count(direct, (s) => s.ava.name) };
  writeJson(path.join(out, 'report.json'), report);
  writeJson(path.join(out, 'sessions.json'), sessions);
  writeJson(path.join(out, 'unmatched.json'), unmatched);
  console.log(`\nreport: ${out}`);
  if (unmatched.length) console.log('unmatched.json holds real caller phrasings; classify them in interrogate.md before changing descriptions.');
  if (navDir) {
    compassState.update(navDir, (c) => {
      c.modes = c.modes || {};
      c.modes.monitor = { ranAt: new Date().toISOString(), interval: iv, sessions: n, routed: outcomes.routed || 0, unmatched: unmatched.length, report: path.relative(navDir, out).split(path.sep).join('/') };
    });
  }
})().catch((e) => {
  console.error(`monitor-navigator: ${describeError(e)}`);
  process.exitCode = 1;
});
