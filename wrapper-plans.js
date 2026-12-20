#!/usr/bin/env node
'use strict';

// Writes one ava-bot-flow-builder plan (bot-flow-plan.json) per wrapper bot flow from a single
// spec, so every routed AVA gets the same escalation queue, wrap-up catalogue and After Contact
// treatment. Plans only: review them, then run ava-bot-flow-builder plan and apply on each, then
// wire-caller-request.js (the builder cannot declare flow inputs).
//
//   node wrapper-plans.js --spec <wrappers.json> [--out <dir>]      default out: <spec dir>/wrappers
//
// wrappers.json:
//   { "prefix": "Acme - ",                         flow names become "<prefix><title> Assistant" unless flow is given
//     "queue": "Acme Support",                     must exist (ensure-queue.js)
//     "wrapUpCodes": "org/wrap-up-codes.json",     relative to the spec; [{ name }] or { codes: [{ name }] }
//     "brand": "Acme",                             used in the transfer lines
//     "navigator": "Acme Front Door Navigator",    named in each wrapper's description
//     "division": "Home", "language": "en-us",
//     "outcome": false, "milestones": false,       outcomes are permanent: only true when the user approved
//     "wrappers": [ { "key": "billing", "title": "Billing", "ava": { "id": "...", "name": "Acme - Billing Assistant" },
//                     "about": "answers billing questions and takes payments",
//                     "summarySetting": { "id": "...", "name": "Acme - Billing Summary" }, "flow": "optional exact name" } ] }

const fs = require('fs');
const path = require('path');
const { parseArgs, readJson, writeJson } = require('./gc.js');

const args = parseArgs(process.argv.slice(2));
if (!args.spec || args.spec === true) {
  console.error('usage: node wrapper-plans.js --spec <wrappers.json> [--out <dir>]');
  process.exit(1);
}
const specPath = path.resolve(args.spec);
const spec = readJson(specPath);
const outDir = path.resolve(args.out && args.out !== true ? args.out : path.join(path.dirname(specPath), 'wrappers'));

const problems = [];
if (!spec.queue) problems.push('queue is required; every unmatched escalation, guardrail stop and error lands there');
if (!Array.isArray(spec.wrappers) || !spec.wrappers.length) problems.push('wrappers must list at least one wrapper');
let codes = [];
if (spec.wrapUpCodes) {
  const file = path.resolve(path.dirname(specPath), spec.wrapUpCodes);
  if (!fs.existsSync(file)) problems.push(`wrap-up code catalogue ${file} not found`);
  else {
    const raw = readJson(file);
    codes = (Array.isArray(raw) ? raw : raw.codes || raw.wrapUpCodes || []).map((c) => c.name || c);
    if (codes.length < 15) problems.push(`the catalogue has ${codes.length} codes; 15-25 is the standard, and every wrapper gets the full set`);
  }
}
for (const w of spec.wrappers || []) {
  if (!w.key || !/^[a-z0-9-]+$/.test(w.key)) problems.push(`wrapper key "${w.key}" must be lower-case letters, digits and hyphens`);
  if (!w.ava || !w.ava.name) problems.push(`${w.key}: ava.name is required (Architect binds the AVA by its exact name)`);
  if (spec.summarization !== false && (!w.summarySetting || !w.summarySetting.name)) problems.push(`${w.key}: summarySetting.name is required while summarization is on (the flow binds it by name)`);
}
if (problems.length) {
  console.error(`spec rejected:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

const brand = spec.brand || String(spec.prefix || '').replace(/\s*-\s*$/, '') || 'our team';
for (const w of spec.wrappers) {
  const flowName = w.flow || `${spec.prefix || ''}${w.title || w.key} Assistant`;
  const plan = {
    _meta: {
      artifact: 'ava-bot-flow-plan',
      status: 'draft',
      ava: { id: w.ava.id || null, publishedVersion: 'latest' },
      sources: [path.basename(specPath)],
      notes: `Navigator-routed wrapper.${spec.outcome ? '' : ' No flow outcome (outcomes are permanent and were not approved).'} After apply, run wire-caller-request.js.`,
    },
    botFlow: {
      name: flowName,
      description: `Wraps the ${w.ava.name}${w.about ? `, which ${w.about}` : ''}. Called by ${spec.navigator ? `the ${spec.navigator}` : 'a Navigator'}; escalations go to the ${spec.queue} queue.`,
      division: spec.division || 'Home',
      defaultLanguage: spec.language || 'en-us',
      audioProfile: 'silent',
      speechToTextEngine: { name: spec.speechToText || 'Microsoft Azure', defaultEngine: true },
    },
    ava: { name: w.ava.name, actionName: 'Call Agentic Virtual Agent', exitReasonVariable: 'Flow.AvaExitReason', inputs: [], outputs: w.outputs || [] },
    escalation: {
      defaultQueue: spec.queue,
      routes: w.routes || [],
      outcomeValueOnEscalation: spec.outcomeValueOnEscalation || 'Success',
      priority: 0,
      preTransferCommunication: spec.preTransfer || 'One moment, please.',
      errorTransferCommunication: spec.errorTransfer || `One moment while I connect you with someone at ${brand}.`,
      failureTransferCommunication: spec.failureTransfer || "I'm sorry, I couldn't connect you right now. Please call back in a few minutes.",
    },
    afterContact: spec.summarization === false && !codes.length ? undefined : {
      summarization: spec.summarization !== false,
      summarySetting: w.summarySetting ? { id: w.summarySetting.id || null, name: w.summarySetting.name } : undefined,
      assignWrapupCodes: codes.length > 0,
      wrapUpCodes: codes,
    },
    speechTextAnalytics: spec.speechTextAnalytics || { enabled: false },
    errorHandling: { enableAgentEscalation: true, errorEventHandover: spec.errorHandover || `Sorry, something went wrong. One moment while I connect you with someone at ${brand}.` },
  };
  if (spec.outcome) plan.outcome = { name: `${spec.prefix || ''}${w.title || w.key} Assistant Containment`, description: 'Success when the assistant resolved the call or routed it deliberately.' };
  if (spec.milestones) plan.milestones = { before: { name: `${spec.prefix || ''}${w.title || w.key} Assistant Started` }, after: { name: `${spec.prefix || ''}${w.title || w.key} Assistant Completed` } };
  const file = path.join(outDir, w.key, 'bot-flow-plan.json');
  writeJson(file, plan);
  console.log(`${w.key}: ${flowName} -> ${w.ava.name} (${codes.length} codes${w.summarySetting ? `, summary ${w.summarySetting.name}` : ''}) -> ${file}`);
}
console.log('\nnext: review each plan, run ava-bot-flow-builder plan and apply on it, then wire-caller-request.js --flows "<names>" --apply');
