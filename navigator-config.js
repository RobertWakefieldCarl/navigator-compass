'use strict';

// Pure operations on a Navigator bot flow configuration, the JSON returned by
// GET /api/v2/flows/{id}/versions/{version}/configuration. Navigator flows do not export to YAML,
// but this configuration can be edited and saved as a new version. navigator-flow.js reads and
// publishes; audit-navigator.js inspects; nothing in this file touches the network.
//
// Every operation refuses rather than guesses when the flow is not in the shape it expects, and
// returns one sentence per change so a dry run shows exactly what a publish would do.

const crypto = require('crypto');

const uuid = () => crypto.randomUUID();
const clone = (v) => JSON.parse(JSON.stringify(v));
const LAST_UTTERANCE = { id: '__SESSION_LAST_COLLECTION_UTTERANCE__', name: 'Session.LastCollectionUtterance' };
const SPECIAL = { failure: '__FAILURE__', timeout: '__TIMEOUT__', maxNoInputs: '__MAX_NO_INPUTS__', maxNoMatches: '__MAX_NO_MATCHES__' };
const SPECIAL_LABEL = { __FAILURE__: 'Failure', __TIMEOUT__: 'Timeout', __MAX_NO_INPUTS__: 'Max No Inputs', __MAX_NO_MATCHES__: 'Max No Matches' };
// Every custom data action shares the platform ErrorBody; these are the bindings Architect writes for it.
const ERROR_BINDINGS = [
  ['errorCode', 'str'], ['status', 'int'], ['correlationId', 'str'], ['entityId', 'str'], ['entityName', 'str'],
  ['userMessage', 'str'], ['userParamsMessage', 'str'], ['userParams.key', 'str_coll'], ['userParams.value', 'str_coll'],
  ['details.errorCode', 'str_coll'], ['details.fieldName', 'str_coll'], ['details.entityId', 'str_coll'], ['details.entityName', 'str_coll'],
];
const PROMISES_PERSON = /\b(connect you|transfer you|put you through|representative|an agent|a person|someone (who|from|on)|a worker|a specialist)\b/i;

// ---------- expressions ----------

const emp = (type) => ({ config: { emp: { pos: 1, text: '', type } }, text: '', type, uiMetaData: { mode: 3 }, metaData: {}, version: 2 });
const lit = (text, type, mode = 1) => ({ config: { lit: { pos: 1, text, type } }, text, type, uiMetaData: { mode }, metaData: {}, version: 2 });
const refMeta = (v) => ({ id: v.id, type: 'str', isSysRef: false, name: v.name });
const variableRef = (v, mode) => ({
  config: { ref: { pos: 1, text: v.name, type: 'str', val: v.id } },
  text: v.name,
  type: 'str',
  uiMetaData: { mode },
  metaData: { references: [refMeta(v)] },
  version: 2,
});
const lastUtterance = (mode = 0) => ({
  config: { sysref: { pos: 1, text: LAST_UTTERANCE.name, type: 'str', val: LAST_UTTERANCE.id } },
  text: LAST_UTTERANCE.name,
  type: 'str',
  uiMetaData: { mode },
  metaData: { references: [{ id: LAST_UTTERANCE.id, type: 'str', isSysRef: true, name: LAST_UTTERANCE.name }] },
  version: 2,
});

// Architect stores the parsed expression with 1-based character offsets into its text. "+" is
// left-associative, so a + b + c is (a + b) + c and each "+" node sits at its operator.
function concat(parts) {
  let text = '';
  let ast = null;
  const references = [];
  for (const part of parts) {
    let plusPos = null;
    if (text) {
      plusPos = text.length + 2;
      text += ' + ';
    }
    const pos = text.length + 1;
    let node;
    if (part.lit !== undefined) {
      text += `"${part.lit.replace(/"/g, '\\"')}"`;
      node = { lit: { pos, text: part.lit, type: 'str' } };
    } else {
      text += part.ref.name;
      node = { ref: { pos, text: part.ref.name, type: 'str', val: part.ref.id } };
      references.push(refMeta(part.ref));
    }
    ast = ast ? { '+': { pos: plusPos, operands: [ast, node], type: 'str' } } : node;
  }
  return { text, ast, references };
}

function say(name, parts, nextAction, nextTracking) {
  const { text, ast, references } = concat(parts);
  const top = Object.values(ast)[0].pos;
  return {
    nextAction,
    trackingId: nextTracking(),
    id: uuid(),
    name,
    uiMetaData: { collapsed: false },
    __type: 'CommunicateAction',
    communication: {
      config: { ToCommunication: { pos: top, text: `ToCommunication(${text})`, operands: [ast], type: 'com' } },
      text,
      type: 'com',
      uiMetaData: { mode: 0, builder: { builderDefId: '__BUILDER_PARTS_GENERIC_COMMUNICATION__', version: 1, id: uuid() } },
      metaData: references.length ? { references } : {},
      version: 2,
    },
    enableBargeIn: { ...emp('bln'), outOfService: true },
  };
}

// The apology lists hold MakeCommunication expressions built the way Architect's text builder writes them.
const communication = (text) => ({
  config: { MakeCommunication: { pos: 1, text: `MakeCommunication(${JSON.stringify(text)})`, operands: [{ lit: { pos: 22, text, type: 'str' } }], type: 'com' } },
  text: `MakeCommunication(\n ${JSON.stringify(text)})`,
  type: 'com',
  uiMetaData: {
    mode: 4,
    builder: {
      builderDefId: '__BUILDER_PARTS_GENERIC_COMMUNICATION__',
      version: 1,
      id: uuid(),
      builderParts: [{
        version: 1,
        id: uuid(),
        builderPartExpressions: [{ config: { lit: { pos: 1, text, type: 'str' } }, text, type: 'str', uiMetaData: { mode: 1 }, metaData: {}, version: 2 }],
        builderPartDefId: '__BUILDER_PART_COMMUNICATION_TEXT__',
        outOfService: false,
      }],
    },
  },
  metaData: {},
  version: 2,
});

const stringVariable = (name) => ({
  id: uuid(), isCollection: false, isInternal: false, isOutput: false, isInput: false, isSecure: false,
  version: '1.0', __type: 'StringVariable', name, initialValue: emp('str'),
});

// Readable text of any expression: literals as written, variables as {Name}. Unset fields carry emp.
function exprText(e) {
  if (!e || typeof e !== 'object') return '';
  const cfg = e.config || {};
  if (cfg.emp) return '';
  const walk = (n) => {
    if (!n || typeof n !== 'object') return '';
    if (n.lit) return n.lit.text;
    if (n.ref) return `{${n.ref.text}}`;
    if (n.sysref) return `{${n.sysref.text}}`;
    const inner = Object.values(n)[0];
    return inner && Array.isArray(inner.operands) ? inner.operands.map(walk).join('') : '';
  };
  const top = Object.values(cfg)[0];
  if (top && Array.isArray(top.operands)) return top.operands.map(walk).join('');
  if (top && (top.lit || top.ref || top.sysref)) return walk(cfg);
  return String(e.text || '').replace(/^"|"$/g, '');
}
const isEmpty = (e) => !e || !!(e.config && e.config.emp) || (!e.config && !e.text);
const usesLastUtterance = (e) => JSON.stringify(e || {}).includes(LAST_UTTERANCE.id);

// ---------- reading ----------

function view(config) {
  const state = (config.flowSequenceItemList || []).find((s) => s.__type === 'BotState');
  if (!state) throw new Error('no BotState in this configuration; is it a bot flow?');
  const actions = state.actionList;
  const byId = (id) => (id ? actions.find((a) => a.id === id) || null : null);
  const ask = actions.find((a) => a.__type === 'AgenticAskForIntentAction');
  if (!ask) throw new Error('no Agentic Ask for Intent action; this is not a Navigator bot flow');
  const start = byId(state.startAction);
  const greeting = start && start.__type === 'CommunicateAction' && start.nextAction === ask.id ? start : null;
  return {
    state,
    actions,
    byId,
    ask,
    greeting,
    exit: actions.find((a) => a.__type === 'ExitBotFlowAction') || null,
    errorSay: actions.find((a) => a.__type === 'CommunicateAction' && a.name === 'Navigator Error') || null,
    category: ask.paths.find((p) => p.isCategory) || null,
  };
}

const outgoing = (a) => [a.nextAction, ...((a.paths || []).map((p) => p.nextActionId))].filter(Boolean);
const referencedBy = (v, id, except = []) => v.actions.filter((a) => !except.includes(a) && outgoing(a).includes(id));
const pathKind = (p) => (p.isCategory ? 'category' : SPECIAL_LABEL[p.outputId] ? 'special' : 'intent');

function routeOf(v, a, avaInput = 'caller_request') {
  if (!a) return { type: 'unwired' };
  if (a.__type === 'CallBotFlowAction') {
    return { type: 'botflow', action: a.name, actionId: a.id, flowId: a.flowId, flowName: a.flowName, outOfService: !!a.flowOutOfService, callerWords: (a.inputs || []).some((i) => usesLastUtterance(i.value)) };
  }
  if (a.__type === 'CallAgenticVirtualAgentAction') {
    const input = (a.inputs || []).find((i) => i.name === avaInput);
    const success = v.byId(((a.paths || []).find((p) => p.outputId === '__SUCCESS__') || {}).nextActionId);
    return {
      type: 'ava', action: a.name, actionId: a.id, avaId: a.agenticVirtualAgentId, avaName: a.agenticVirtualAgentName, version: a.agenticVirtualAgentVersion,
      callerWords: input ? usesLastUtterance(input.value) : null, callerRequestInput: !!input, afterSuccess: success ? success.__type : null,
    };
  }
  if (a.__type === 'CommunicateAction') {
    const next = v.byId(a.nextAction);
    const text = exprText(a.communication);
    return { type: 'speak', action: a.name, actionId: a.id, text, then: next ? next.__type : null, thenFlow: next && next.__type === 'CallBotFlowAction' ? next.flowName : null, promisesPerson: PROMISES_PERSON.test(text) };
  }
  if (a.__type === 'DataAction') return { type: 'dataAction', action: a.name, actionId: a.id, dataActionId: a.actionId };
  return { type: a.__type, action: a.name, actionId: a.id };
}

function summarize(config, { avaInput = 'caller_request' } = {}) {
  const v = view(config);
  const u = config.userInputSettings || {};
  const hasApologyLists = Array.isArray(u.noInputsApologies) && Array.isArray(u.noMatchApologies);
  const greetingText = v.greeting ? exprText(v.greeting.communication) : null;
  const paths = v.ask.paths.map((p) => {
    const next = v.byId(p.nextActionId);
    return { label: p.label, outputId: p.outputId, kind: pathKind(p), next: next ? { id: next.id, name: next.name, type: next.__type } : null, route: routeOf(v, next, avaInput) };
  });
  const dataActions = v.actions.filter((a) => a.__type === 'DataAction').map((a) => ({
    name: a.name,
    actionId: a.actionId,
    actionName: a.actionName,
    inputs: Object.fromEntries((a.inputs || []).map((i) => [i.name, exprText(i.value) || (usesLastUtterance(i.value) ? `{${LAST_UTTERANCE.name}}` : '')])),
  }));
  const maxNoMatches = paths.find((p) => p.outputId === SPECIAL.maxNoMatches);
  const kbAction = maxNoMatches && maxNoMatches.next && maxNoMatches.next.type === 'DataAction' ? dataActions.find((d) => d.name === maxNoMatches.next.name) : null;
  return {
    name: config.name,
    greeting: v.greeting ? { text: greetingText, asksQuestion: /\?\s*$/.test(greetingText) || /\bhow (can|may) i help\b/i.test(greetingText) } : null,
    apologies: hasApologyLists
      ? { noInput: u.noInputsApologies.map(exprText), noMatch: u.noMatchApologies.map(exprText), noInputsMax: exprText(u.noInputsMax) || null, noMatchesMax: exprText(u.noMatchesMax) || null }
      : null,
    paths,
    unwired: paths.filter((p) => !p.next).map((p) => `${p.label} (${p.kind})`),
    routes: paths.filter((p) => p.kind === 'intent').map((p) => ({ intent: p.label, ...p.route })),
    directAvas: [...new Map(v.actions.filter((a) => a.__type === 'CallAgenticVirtualAgentAction').map((a) => [a.agenticVirtualAgentId, { id: a.agenticVirtualAgentId, name: a.agenticVirtualAgentName, version: a.agenticVirtualAgentVersion }])).values()],
    botFlows: [...new Map(v.actions.filter((a) => a.__type === 'CallBotFlowAction').map((a) => [a.flowId, { id: a.flowId, name: a.flowName }])).values()],
    dataActions,
    kbFallback: kbAction ? { action: kbAction.name, knowledgeBaseId: kbAction.inputs.knowledgeBaseId || null } : null,
    actionCount: v.actions.length,
  };
}

// Structural problems a save would accept but a caller would hit: dangling ids, unreachable actions,
// reused tracking ids, and manifest entries that no longer match the actions.
function check(config) {
  const v = view(config);
  const errors = [];
  const warnings = [];
  const ids = new Set();
  for (const a of v.actions) {
    if (ids.has(a.id)) errors.push(`duplicate action id ${a.id} (${a.name})`);
    ids.add(a.id);
  }
  for (const a of v.actions) for (const id of outgoing(a)) if (!ids.has(id)) errors.push(`${a.name} points at missing action ${id}`);
  if (!ids.has(v.state.startAction)) errors.push(`startAction ${v.state.startAction} is missing`);
  const seen = new Set();
  const queue = [v.state.startAction];
  while (queue.length) {
    const id = queue.shift();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const a = v.byId(id);
    if (a) queue.push(...outgoing(a));
  }
  for (const a of v.actions) {
    if (seen.has(a.id)) continue;
    (a.__type === 'ExitBotFlowAction' ? warnings : errors).push(`unreachable: ${a.name} (${a.__type})`);
  }
  const maxTracking = Math.max(0, ...v.actions.map((a) => a.trackingId || 0));
  if (config.nextTrackingNumber !== undefined && maxTracking >= config.nextTrackingNumber) errors.push(`nextTrackingNumber ${config.nextTrackingNumber} is not above the highest trackingId ${maxTracking}`);
  const m = config.manifest || {};
  const listed = (key) => new Set((m[key] || []).map((x) => String(x.id).split('~')[0]));
  for (const a of v.actions) {
    if (a.__type === 'CallBotFlowAction' && !listed('botFlow').has(a.flowId)) warnings.push(`manifest.botFlow lacks ${a.flowName}`);
    if (a.__type === 'CallAgenticVirtualAgentAction' && !listed('agenticVirtualAgent').has(a.agenticVirtualAgentId)) warnings.push(`manifest.agenticVirtualAgent lacks ${a.agenticVirtualAgentName}`);
    if (a.__type === 'DataAction' && !listed('dataAction').has(a.actionId)) warnings.push(`manifest.dataAction lacks ${a.actionName}`);
  }
  for (const b of m.botFlow || []) if (!v.actions.some((a) => a.flowId === b.id)) warnings.push(`manifest.botFlow lists ${b.name}, which no action calls`);
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

// Rebuilds the manifest entries and UI caches for called bot flows and AVAs from the actions, so a
// reroute or repin never leaves a stale reference behind. Data actions and the schema are untouched.
function syncManifest(config, v, flowInfo = {}) {
  const m = config.manifest = config.manifest || {};
  const ui = config.uiMetaData = config.uiMetaData || {};
  const group = (list, key, entry) => {
    const out = new Map();
    for (const a of list) {
      const k = key(a);
      if (!out.has(k)) out.set(k, { ...entry(a), context: [] });
      out.get(k).context.push({ actionName: a.__type === 'CallBotFlowAction' ? 'Call Bot Flow' : 'Call Agentic Virtual Agent', id: a.id, name: a.name });
    }
    return [...out.values()];
  };
  const flows = v.actions.filter((a) => a.__type === 'CallBotFlowAction');
  const avas = v.actions.filter((a) => a.__type === 'CallAgenticVirtualAgentAction');
  if (flows.length) m.botFlow = group(flows, (a) => a.flowId, (a) => ({ name: a.flowName, id: a.flowId, version: 'published' }));
  else delete m.botFlow;
  if (avas.length) {
    m.agenticVirtualAgent = group(avas, (a) => a.agenticVirtualAgentId, (a) => ({ name: a.agenticVirtualAgentName, id: a.agenticVirtualAgentId }));
    if (m.agenticVirtualAgentVersion) m.agenticVirtualAgentVersion = group(avas, (a) => a.agenticVirtualAgentVersionId, (a) => ({ name: a.agenticVirtualAgentVersion, id: a.agenticVirtualAgentVersionId }));
  } else {
    delete m.agenticVirtualAgent;
    delete m.agenticVirtualAgentVersion;
  }

  const flowIds = new Set(flows.map((a) => a.flowId));
  if (Array.isArray(ui.botFlows) || Object.keys(flowInfo).length) {
    const template = (ui.botFlows || [])[0];
    const kept = (ui.botFlows || []).filter((b) => flowIds.has(b.id));
    for (const id of flowIds) {
      if (kept.some((b) => b.id === id) || !flowInfo[id] || !template) continue;
      const f = flowInfo[id];
      const info = { ...clone(template), name: f.name, id: f.id, publishedVersion: { name: f.publishedVersion.id }, supportedLanguages: (f.supportedLanguages || []).map((l) => ({ isDefault: !!l.isDefault, language: l.language })), division: f.division ? { id: f.division.id, name: f.division.name } : template.division };
      delete info.nluInfo;
      delete info.alternateFlowInfos;
      kept.push({ ...info, alternateFlowInfos: [{ ...clone(info), version: f.publishedVersion.id }] });
    }
    if (kept.length) ui.botFlows = kept;
    else delete ui.botFlows;
  }
  const avaIds = new Set(avas.map((a) => a.agenticVirtualAgentId));
  const versionIds = new Set(avas.map((a) => a.agenticVirtualAgentVersionId));
  if (Array.isArray(ui.agenticVirtualAgents)) {
    ui.agenticVirtualAgents = ui.agenticVirtualAgents.filter((x) => avaIds.has(x.id));
    if (!ui.agenticVirtualAgents.length) delete ui.agenticVirtualAgents;
  }
  if (Array.isArray(ui.agenticVirtualAgentsVersions)) {
    ui.agenticVirtualAgentsVersions = ui.agenticVirtualAgentsVersions.filter((x) => versionIds.has(x.id));
    if (!ui.agenticVirtualAgentsVersions.length) delete ui.agenticVirtualAgentsVersions;
  }
}

// ---------- operations ----------

function resolveAction(v, target) {
  if (target === 'error') {
    if (!v.errorSay) throw new Error('no "Navigator Error" action to wire to');
    return v.errorSay;
  }
  if (target === 'exit') {
    if (!v.exit) throw new Error('no Exit Bot Flow action');
    return v.exit;
  }
  const hits = v.actions.filter((a) => a.id === target || a.name === target);
  if (hits.length !== 1) throw new Error(`target "${target}" matches ${hits.length} actions; use an action id`);
  return hits[0];
}

const OPS = {
  greeting(config, v, o, t) {
    if (o.remove) {
      if (!v.greeting) return ['no greeting to remove'];
      if (referencedBy(v, v.greeting.id).length) throw new Error('the greeting is referenced by another action; inspect before removing');
      const was = exprText(v.greeting.communication);
      v.state.startAction = v.greeting.nextAction;
      v.actions.splice(v.actions.indexOf(v.greeting), 1);
      return [`removed greeting "${was}"; the flow now starts at the Agentic Ask for Intent`];
    }
    const text = String(o.text || '').trim();
    if (!text) throw new Error('greeting needs text, or remove: true');
    if (/\?/.test(text) && !o.allowQuestion) throw new Error('the greeting asks a question, and the Agentic Ask for Intent asks its own, so callers would hear two; pass allowQuestion: true to keep it anyway');
    if (!v.greeting) {
      const g = say('Greeting', [{ lit: text }], v.state.startAction, t);
      v.actions.splice(v.actions.indexOf(v.ask), 0, g);
      v.state.startAction = g.id;
      return [`added greeting "${text}" before the Agentic Ask for Intent`];
    }
    const c = v.greeting.communication;
    const top = c.config && c.config.ToCommunication;
    if (!top || top.operands.length !== 1 || !top.operands[0].lit) throw new Error('the greeting is not a single piece of text; remove it and add a new one, or edit it in Architect');
    const was = top.operands[0].lit.text;
    top.text = `ToCommunication(${JSON.stringify(text)})`;
    top.operands[0].lit.text = text;
    c.text = JSON.stringify(text);
    return [`greeting "${was}" -> "${text}"`];
  },

  apologies(config, v, o) {
    const u = config.userInputSettings;
    if (!u || !Array.isArray(u.noInputsApologies) || !Array.isArray(u.noMatchApologies)) {
      throw new Error("this configuration has no saved user input settings (userInputSettings is empty), so there is no apology list to fill. Open the Navigator in Architect, open Settings > User Input, save and publish once, then read the flow again");
    }
    const out = [];
    for (const [key, list] of [['noInputsApologies', o.noInput], ['noMatchApologies', o.noMatch]]) {
      if (!list) continue;
      if (!Array.isArray(list) || !list.every((s) => typeof s === 'string' && s.trim())) throw new Error(`${key} must be a list of sentences`);
      if (u[key].length && !o.replace) throw new Error(`${key} already has ${u[key].length}; pass replace: true to overwrite`);
      u[key] = list.map(communication);
      out.push(`${key}: ${list.map((s) => `"${s}"`).join(', ')}`);
    }
    if (!out.length) throw new Error('apologies needs noInput and/or noMatch');
    return out;
  },

  wire(config, v, o) {
    const pairs = [];
    if (o.catchAll) pairs.push([v.category, o.catchAll, 'category catch-all']);
    for (const [k, outputId] of Object.entries(SPECIAL)) if (o[k]) pairs.push([v.ask.paths.find((p) => p.outputId === outputId), o[k], SPECIAL_LABEL[outputId]]);
    for (const [label, target] of Object.entries(o.intents || {})) pairs.push([v.ask.paths.find((p) => p.label === label && !p.isCategory), target, label]);
    if (!pairs.length) throw new Error('wire needs catchAll, failure, timeout, maxNoInputs, maxNoMatches or intents');
    const out = [];
    for (const [p, target, label] of pairs) {
      if (!p) throw new Error(`no Agentic Ask path for ${label}`);
      const to = resolveAction(v, target);
      const from = v.byId(p.nextActionId);
      if (from && from.id === to.id) { out.push(`${label} already goes to ${to.name}`); continue; }
      if (from && !o.overwrite) throw new Error(`${label} already goes to ${from.name}; pass overwrite: true to change it`);
      p.nextActionId = to.id;
      out.push(`${label}: ${from ? from.name : 'unwired'} -> ${to.name}`);
    }
    return out;
  },

  callerWords(config, v, o) {
    const variable = o.variable || 'Flow.CallerRequest';
    const avaInput = o.avaInput || 'caller_request';
    const out = [];
    let flows = 0;
    let seeded = 0;
    for (const a of v.actions.filter((x) => x.__type === 'CallBotFlowAction')) {
      // Input Text is a different mechanism: it seeds the called flow's own classification. Only on request.
      if (o.inputText && isEmpty(a.inputText)) { a.inputText = lastUtterance(); seeded += 1; }
      a.inputs = a.inputs || [];
      const have = a.inputs.find((i) => i.name === variable);
      if (have && usesLastUtterance(have.value)) continue;
      if (have && !isEmpty(have.value)) { out.push(`${a.name}: ${variable} is already set to ${exprText(have.value)}; left alone`); continue; }
      if (have) have.value = lastUtterance();
      else a.inputs.push({ name: variable, value: lastUtterance() });
      flows += 1;
    }
    if (flows) out.push(`${flows} Call Bot Flow action${flows === 1 ? '' : 's'}: ${variable} = ${LAST_UTTERANCE.name} (each destination flow must declare ${variable} as an input; wire-caller-request.js does that for wrappers)`);
    if (seeded) out.push(`${seeded} Call Bot Flow action${seeded === 1 ? '' : 's'}: Input Text = ${LAST_UTTERANCE.name}`);
    let avas = 0;
    const missing = new Map();
    for (const a of v.actions.filter((x) => x.__type === 'CallAgenticVirtualAgentAction')) {
      a.inputs = a.inputs || [];
      const have = a.inputs.find((i) => i.name === avaInput);
      if (have && usesLastUtterance(have.value)) continue;
      if (have && !isEmpty(have.value)) { out.push(`${a.name}: ${avaInput} is already set to ${exprText(have.value)}; left alone`); continue; }
      if (!have && !o.addMissing) {
        const k = `${a.agenticVirtualAgentName} ${a.agenticVirtualAgentVersion}`;
        missing.set(k, (missing.get(k) || 0) + 1);
        continue;
      }
      if (have) have.value = lastUtterance();
      else a.inputs.push({ name: avaInput, value: lastUtterance() });
      avas += 1;
    }
    if (avas) out.push(`${avas} direct AVA call${avas === 1 ? '' : 's'}: ${avaInput} = ${LAST_UTTERANCE.name}`);
    // A call action's inputs are fixed when the Navigator is built; a repin does not add new ones.
    for (const [k, n] of missing) out.push(`${k} (${n} call${n === 1 ? '' : 's'}): the call has no ${avaInput} input. If that version declares ${avaInput} in Start Context, rerun with addMissing: true; if not, bind it first (bind-start-context.js) and repin`);
    if (!out.length) out.push('every route already passes the caller\'s words');
    return out;
  },

  repin(config, v, o) {
    const wanted = Object.fromEntries(Object.entries(o.avas || {}).map(([id, ver]) => [id, /^\d+$/.test(String(ver)) ? `${ver}.0` : String(ver)]));
    if (!Object.keys(wanted).length) throw new Error('repin needs avas: { "<ava id>": "<version>" }');
    const out = [];
    for (const id of Object.keys(wanted)) {
      const calls = v.actions.filter((a) => a.__type === 'CallAgenticVirtualAgentAction' && a.agenticVirtualAgentId === id);
      if (!calls.length) throw new Error(`AVA ${id} is not called directly by this Navigator`);
      const from = [...new Set(calls.map((a) => a.agenticVirtualAgentVersion))].join(', ');
      if (calls.every((a) => a.agenticVirtualAgentVersion === wanted[id])) { out.push(`${calls[0].agenticVirtualAgentName} already on ${wanted[id]}`); continue; }
      for (const a of calls) {
        a.agenticVirtualAgentVersion = wanted[id];
        a.agenticVirtualAgentVersionId = `${id}~${wanted[id]}`;
      }
      out.push(`${calls[0].agenticVirtualAgentName}: ${from} -> ${wanted[id]} (${calls.length} action${calls.length === 1 ? '' : 's'})`);
    }
    syncManifest(config, v);
    return out;
  },

  // Points intents (and optionally the category catch-all) at a bot flow, typically a wrapper that
  // adds escalation and After Contact. Replaced direct AVA calls and Say actions are removed once
  // nothing else uses them. flowInfo comes from a live lookup (navigator-flow.js patch does it).
  route(config, v, o, t, ctx) {
    const flow = (ctx.flowInfo || {})[o.flowId];
    if (!flow) throw new Error(`route: bot flow ${o.flowId} was not looked up; navigator-flow.js patch resolves it live`);
    if (!flow.publishedVersion) throw new Error(`route: ${flow.name} is not published`);
    const labels = [...(o.intents || [])];
    if (o.catchAll) {
      if (!v.category) throw new Error('route: no category catch-all path');
      labels.push(v.category.label);
    }
    if (!labels.length) throw new Error('route needs intents and/or catchAll: true');
    const template = v.actions.find((a) => a.__type === 'CallBotFlowAction');
    const variable = o.variable || 'Flow.CallerRequest';
    const name = o.actionName || `Call ${flow.name}`;
    const out = [];
    for (const label of labels) {
      const p = label === (v.category && v.category.label) && o.catchAll ? v.category : v.ask.paths.find((x) => x.label === label && !x.isCategory);
      if (!p) throw new Error(`route: no Agentic Ask path for ${label}`);
      const current = v.byId(p.nextActionId);
      const drop = [];
      let next;
      if (!current) next = v.exit && v.exit.id;
      else if (current.__type === 'CallAgenticVirtualAgentAction') { next = ((current.paths || []).find((x) => x.outputId === '__SUCCESS__') || {}).nextActionId; drop.push(current); }
      else if (current.__type === 'CommunicateAction') {
        next = current.nextAction;
        drop.push(current);
        const after = v.byId(next);
        if (after && after.__type === 'CallBotFlowAction') { next = after.nextAction; drop.push(after); }
      } else if (current.__type === 'CallBotFlowAction') {
        if (current.flowId === flow.id) { out.push(`${label} already calls ${flow.name}`); continue; }
        next = current.nextAction;
        drop.push(current);
      } else throw new Error(`route: ${label} leads to ${current.__type} ${current.name}; inspect before rerouting`);
      const end = v.byId(next);
      if (!end || end.__type !== 'ExitBotFlowAction') throw new Error(`route: ${label} does not end at Exit Bot Flow; inspect before rerouting`);

      const action = template ? clone(template) : {
        flowLatestVersion: true, uiMetaData: { collapsed: false }, flowOutOfService: false, __type: 'CallBotFlowAction',
        exitReason: emp('str'), intent: emp('str'), inputText: emp('str'), paths: [],
      };
      Object.assign(action, {
        id: uuid(), trackingId: t(), name, flowId: flow.id, flowName: flow.name, flowLatestVersion: true, flowOutOfService: false,
        nextAction: next, inputs: o.callerWords ? [{ name: variable, value: lastUtterance() }] : [], outputs: [],
      });
      delete action.flowDebugPublished;
      v.actions.splice(current ? v.actions.indexOf(current) : v.actions.indexOf(v.ask) + 1, 0, action);
      p.nextActionId = action.id;
      const removed = [];
      for (const d of drop) {
        if (referencedBy(v, d.id, drop).length || v.ask.paths.some((x) => x.nextActionId === d.id)) continue;
        v.actions.splice(v.actions.indexOf(d), 1);
        removed.push(d.name);
      }
      out.push(`${label}: ${current ? current.name : 'unwired'} -> ${name}${removed.length ? ` (removed ${removed.join(', ')})` : ''}`);
    }
    syncManifest(config, v, ctx.flowInfo);
    return out;
  },

  kbSwap(config, v, o) {
    if (!o.from || !o.to) throw new Error('kbSwap needs from and to knowledge base ids');
    const hits = [];
    for (const a of v.actions.filter((x) => x.__type === 'DataAction')) {
      for (const i of a.inputs || []) if (i.name === 'knowledgeBaseId' && i.value && i.value.config && i.value.config.lit && i.value.config.lit.text === o.from) hits.push([a, i]);
    }
    if (!hits.length) throw new Error(`no data action input knowledgeBaseId is the literal ${o.from}`);
    for (const [, i] of hits) {
      i.value.text = o.to;
      i.value.config.lit.text = o.to;
    }
    if (JSON.stringify(config).includes(o.from)) throw new Error(`knowledge base ${o.from} is still referenced elsewhere in the flow; inspect before swapping`);
    return hits.map(([a]) => `${a.name}: knowledgeBaseId ${o.from} -> ${o.to}`);
  },

  // Max No Matches -> Search Knowledge -> answer empty? -> read the answer or say none was found -> Exit.
  // contract is the flattened data action (GET /api/v2/integrations/actions/{id}?expand=contract&flatten=true).
  kbFallback(config, v, o, t) {
    const action = o.contract;
    if (!action || !action.contract || !action.id) throw new Error('kbFallback needs contract: the flattened knowledge search data action (kb-fallback.js writes it)');
    if (!o.knowledgeBaseId) throw new Error('kbFallback needs knowledgeBaseId');
    if (!v.exit || !v.errorSay) throw new Error('kbFallback needs the Exit Bot Flow and Navigator Error actions that build_navigator creates');
    const maxNoMatches = v.ask.paths.find((p) => p.outputId === SPECIAL.maxNoMatches);
    if (!maxNoMatches) throw new Error('no Max No Matches path');
    if (maxNoMatches.nextActionId && maxNoMatches.nextActionId !== v.errorSay.id) throw new Error(`Max No Matches goes to ${v.byId(maxNoMatches.nextActionId).name}, not Navigator Error; inspect before inserting`);
    if (v.actions.some((a) => a.name === 'Search Knowledge')) throw new Error('the flow already has a Search Knowledge action; use kbSwap to change its knowledge base');
    const closing = o.closing ? ` ${o.closing.trim()}` : '';
    const answerIntro = o.answerIntro || "Here's some information that may help. ";
    const noAnswer = o.noAnswer || `I'm sorry, I couldn't find an answer to that.${closing}`;

    const answerVar = stringVariable('Flow.KnowledgeAnswer');
    const titleVar = stringVariable('Flow.KnowledgeTitle');
    const searchIdVar = stringVariable('Flow.KnowledgeSearchId');
    const taken = new Set((config.variables || []).map((x) => x.name));
    for (const x of [answerVar, titleVar, searchIdVar]) if (taken.has(x.name)) throw new Error(`variable ${x.name} already exists`);
    config.variables = [...(config.variables || []), answerVar, titleVar, searchIdVar];

    const readAnswer = say('Read Knowledge Answer', [{ lit: answerIntro }, { ref: answerVar }, ...(closing ? [{ lit: closing }] : [])], v.exit.id, t);
    const none = say('Knowledge No Answer', [{ lit: noAnswer }], v.exit.id, t);
    const decision = {
      trackingId: t(), id: uuid(), name: 'Knowledge answer empty?', uiMetaData: { collapsed: false }, __type: 'DecisionAction', nextAction: none.id,
      expression: {
        config: { IsNotSetOrEmpty: { pos: 1, operands: [{ ref: { pos: 17, text: answerVar.name, type: 'str', val: answerVar.id } }], type: 'bln' } },
        text: `IsNotSetOrEmpty(${answerVar.name})`, type: 'bln', uiMetaData: { mode: 0 }, metaData: { references: [refMeta(answerVar)] }, version: 2,
      },
      paths: [
        { nextActionId: none.id, label: 'Yes', outputId: '__YES__', isCategory: false },
        { nextActionId: readAnswer.id, label: 'No', outputId: '__NO__', isCategory: false },
      ],
    };
    const search = {
      actionName: action.name, actionId: action.id, category: { id: action.category, name: action.category }, useSuggestedTimeout: false,
      trackingId: t(), id: uuid(), name: 'Search Knowledge', uiMetaData: { collapsed: false }, __type: 'DataAction', nextAction: v.errorSay.id,
      errorBindings: ERROR_BINDINGS.map(([name, type]) => ({ name, value: emp(type) })),
      processingPrompt: emp('pmt'),
      inputs: [{ name: 'query', value: lastUtterance() }, { name: 'knowledgeBaseId', value: lit(o.knowledgeBaseId, 'str') }],
      outputs: [{ name: 'speakText', value: variableRef(answerVar, 2) }, { name: 'title', value: variableRef(titleVar, 2) }, { name: 'searchId', value: variableRef(searchIdVar, 2) }],
      timeout: lit(o.timeout || 'P0D0H0M5S0F', 'dur'),
      paths: [
        { nextActionId: decision.id, label: 'Success', outputId: '__SUCCESS__' },
        { nextActionId: v.errorSay.id, label: 'Failure', outputId: '__FAILURE__' },
        { nextActionId: v.errorSay.id, label: 'Timeout', outputId: '__TIMEOUT__' },
      ],
    };
    v.actions.push(search, decision, readAnswer, none);
    maxNoMatches.nextActionId = search.id;
    config.manifest.dataAction = [...(config.manifest.dataAction || []), { name: action.name, id: action.id, context: [{ actionName: 'Call Data Action', id: search.id, name: search.name }] }];
    const withNames = (schema) => ({ ...schema, properties: Object.fromEntries(Object.entries(schema.properties || {}).map(([k, p]) => [k, { ...p, name: k, required: (schema.required || []).includes(k) }])) });
    const c = action.contract;
    config.uiMetaData = config.uiMetaData || {};
    config.uiMetaData.actionServiceActions = [...(config.uiMetaData.actionServiceActions || []), {
      id: action.id, name: action.name, category: action.category,
      contract: {
        input: { inputSchemaFlattened: { schema: c.input.inputSchemaFlattened.schema } },
        output: { errorSchemaFlattened: { schema: c.output.errorSchemaFlattened.schema }, successSchemaFlattened: { schema: c.output.successSchemaFlattened.schema } },
      },
      result: 'ok',
      inputSchema: withNames(c.input.inputSchemaFlattened.schema),
      successSchema: withNames(c.output.successSchemaFlattened.schema),
      errorSchema: withNames(c.output.errorSchemaFlattened.schema),
    }];
    return [
      `Max No Matches: Navigator Error -> Search Knowledge (${action.name}, knowledge base ${o.knowledgeBaseId})`,
      `  confident answer -> "${exprText(readAnswer.communication)}" -> Exit`,
      `  no answer -> "${noAnswer}" -> Exit; Failure and Timeout -> Navigator Error`,
    ];
  },
};

// ops is a list of { op, ...options }, applied in order to a copy of config.
function applyOps(config, ops, ctx = {}) {
  const out = clone(config);
  const v = view(out);
  let tracking = Math.max(out.nextTrackingNumber || 0, 1 + Math.max(0, ...v.actions.map((a) => a.trackingId || 0)));
  const t = () => tracking++;
  const changes = [];
  for (const o of ops) {
    const fn = OPS[o.op];
    if (!fn) throw new Error(`unknown op "${o.op}"; expected one of ${Object.keys(OPS).join(', ')}`);
    const fresh = view(out);
    const lines = fn(out, fresh, o, t, ctx);
    changes.push(...lines.map((l) => `${o.op}: ${l}`));
  }
  out.nextTrackingNumber = tracking;
  return { config: out, changes };
}

module.exports = { LAST_UTTERANCE, OPS, PROMISES_PERSON, SPECIAL, SPECIAL_LABEL, applyOps, check, exprText, isEmpty, summarize, syncManifest, usesLastUtterance, view };
