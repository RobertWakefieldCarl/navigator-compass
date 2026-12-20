'use strict';

// Reads, validates, normalizes and appends to compass.json. Every script that reads run state
// goes through normalize(), so older shapes (supporting, wrappers, an object-valued knowledge,
// plain-string decisions, build history inside modes.build) read the same as the current one.

const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 2;
const SKILL_VERSION = '1.4.0';
const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, 'compass.schema.json'), 'utf8'));

const clone = (v) => JSON.parse(JSON.stringify(v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);

// A deliberately small JSON Schema subset: type, required, properties, additionalProperties,
// items, enum and local $ref. Enough for compass.schema.json; nothing else depends on it.
function validate(value, schema = SCHEMA, at = 'compass', root = SCHEMA, out = []) {
  if (schema.$ref) return validate(value, schema.$ref.replace(/^#\//, '').split('/').reduce((n, k) => n[k], root), at, root, out);
  if (schema.type) {
    const types = [].concat(schema.type);
    const t = typeOf(value);
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) {
      out.push(`${at}: expected ${types.join(' or ')}, found ${t}`);
      return out;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);
  if (isObj(value)) {
    for (const k of schema.required || []) if (value[k] === undefined) out.push(`${at}: missing ${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      if (schema.properties && schema.properties[k]) validate(v, schema.properties[k], `${at}.${k}`, root, out);
      else if (isObj(schema.additionalProperties)) validate(v, schema.additionalProperties, `${at}.${k}`, root, out);
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => validate(v, schema.items, `${at}[${i}]`, root, out));
  return out;
}

// Returns { compass, changes }: the current shape plus a sentence per conversion, so a caller can
// show exactly what --normalize would rewrite.
function normalize(input) {
  const c = clone(input || {});
  const changes = [];
  const note = (s) => changes.push(s);

  if (typeof c.runMode === 'string' && !['guided', 'autopilot'].includes(c.runMode)) {
    const mode = /^autopilot/i.test(c.runMode) ? 'autopilot' : 'guided';
    c.runModeNote = c.runMode;
    c.runMode = mode;
    note(`runMode "${c.runModeNote}" -> "${mode}" (original kept in runModeNote)`);
  }

  if (Array.isArray(c.decisions) && c.decisions.some((d) => typeof d === 'string')) {
    c.decisions = c.decisions.map((d) => (typeof d === 'string' ? { gate: 'unspecified', took: d, by: 'unknown' } : d));
    note('plain-string decisions -> { gate, took, by } entries');
  }

  // Escalation: older runs used supporting or wrappers (documented shape before 1.4).
  const legacy = c.supporting || c.wrappers;
  if (isObj(legacy)) {
    const key = c.supporting ? 'supporting' : 'wrappers';
    c.escalation = { ...(isObj(c.escalation) ? c.escalation : {}) };
    for (const k of ['queue', 'wrapUpCodes', 'summarySettings', 'milestones']) {
      if (legacy[k] !== undefined && c.escalation[k] === undefined) c.escalation[k] = legacy[k];
    }
    if (Array.isArray(legacy.knowledgeBases)) {
      const kb = legacy.knowledgeBases.map((k) => ({ kind: 'knowledgeBase', ...k }));
      c.knowledge = [...(Array.isArray(c.knowledge) ? c.knowledge : []), ...kb.filter((k) => !(c.knowledge || []).some((x) => x.id === k.id))];
    }
    delete c[key];
    note(`${key} -> escalation${Array.isArray(legacy.knowledgeBases) ? ' and knowledge' : ''}`);
  }
  if (isObj(c.escalation) && isObj(c.escalation.wrapUpCodes) && c.escalation.wrapUpCodes.file && !c.escalation.wrapUpCodes.catalog) {
    c.escalation.wrapUpCodes.catalog = c.escalation.wrapUpCodes.file;
    delete c.escalation.wrapUpCodes.file;
    note('escalation.wrapUpCodes.file -> catalog');
  }
  if (isObj(c.escalation) && isObj(c.escalation.queue) && c.escalation.queue.created !== undefined && c.escalation.queue.createdByRun === undefined) {
    c.escalation.queue.createdByRun = !!c.escalation.queue.created;
    delete c.escalation.queue.created;
    note('escalation.queue.created -> createdByRun');
  }
  if (isObj(c.escalation) && Array.isArray(c.escalation.wrappers) && !c.escalation.decision) {
    c.escalation.decision = 'wrappers';
    note('escalation.decision inferred as "wrappers" from the wrapper list');
  }

  // Knowledge as one object (some older runs) -> list.
  if (isObj(c.knowledge)) {
    const k = c.knowledge;
    const list = [];
    const kb = k.knowledgeBase || (k.id ? k : null);
    if (kb) {
      const entry = { id: kb.id, name: kb.name, kind: 'knowledgeBase' };
      const articles = (k.import && k.import.articles) || kb.articles;
      if (articles !== undefined) entry.articles = Number(articles);
      if (k.research) entry.research = k.research;
      if (k.import) entry.import = k.import;
      if (kb.contentSearch !== undefined) entry.contentSearch = kb.contentSearch;
      if (kb.coreLanguage) entry.coreLanguage = kb.coreLanguage;
      list.push(entry);
    }
    c.knowledge = list;
    note('knowledge object -> list of knowledge entries');
  }
  if (Array.isArray(c.knowledge)) {
    for (const k of c.knowledge) {
      if (!k.kind) k.kind = 'knowledgeBase';
      if (typeof k.articles === 'string' && /^\d+$/.test(k.articles)) k.articles = Number(k.articles);
    }
  }

  // Build history kept inside modes.build (navigatorVersion, rollbackVersion, history) -> builds[].
  const b = c.modes && c.modes.build;
  if (isObj(b) && b.navigatorVersion && !Array.isArray(c.builds)) {
    c.builds = [{
      at: String(b.ranAt || ''),
      how: 'unknown',
      flowId: (c.flowIds && c.flowIds.botFlowId) || undefined,
      fromVersion: b.rollbackVersion ? String(b.rollbackVersion) : undefined,
      toVersion: String(b.navigatorVersion),
      rollbackConfig: b.rollback || undefined,
      changes: Array.isArray(b.changes) ? b.changes : undefined,
    }];
    note(`modes.build version ${b.navigatorVersion} -> builds[] (modes.build kept as written)`);
  }

  if (Array.isArray(c.manualSteps)) {
    let coerced = false;
    for (const s of c.manualSteps) {
      if (!['pending', 'done', 'skipped'].includes(s.status)) {
        const raw = String(s.status || '');
        s.statusNote = raw;
        s.status = /^(done|complete)/i.test(raw) ? 'done' : /^skip/i.test(raw) ? 'skipped' : 'pending';
        coerced = true;
      }
    }
    if (coerced) note('manualSteps status values coerced to pending, done or skipped (original kept in statusNote)');
  }

  if (c.schemaVersion !== SCHEMA_VERSION) {
    c.schemaVersion = SCHEMA_VERSION;
    if (changes.length) note(`schemaVersion -> ${SCHEMA_VERSION}`);
  }
  return { compass: c, changes };
}

// What teardown can reasonably infer for runs written before the created ledger existed. Every
// inferred item is marked inferred so teardown leaves it unselected until the user opts in.
function inferCreated(c) {
  const out = [];
  const add = (type, id, name, extra = {}) => { if (id && !out.some((x) => x.id === id)) out.push({ type, id, name: name || '', inferred: true, ...extra }); };
  const f = c.flowIds || {};
  add('botFlow', f.botFlowId, f.botFlowName);
  add('inboundCallFlow', f.inboundCallFlowId, f.inboundCallFlowName);
  add('intentCategory', f.categoryId, '');
  if (c.cca && c.cca.created) add('ccaSchema', c.cca.schemaId, c.cca.schemaName, { permanent: true });
  const e = c.escalation || {};
  if (e.queue && e.queue.createdByRun) add('queue', e.queue.id, e.queue.name);
  for (const w of e.wrappers || []) {
    add('wrapperFlow', w.flowId, w.name);
    if (w.outcome && w.outcome.id) add('flowOutcome', w.outcome.id, w.outcome.name, { permanent: true });
    if (w.summarySettingId) add('summarySetting', w.summarySettingId, '');
  }
  for (const k of c.knowledge || []) if (k.createdByRun) add(k.kind || 'knowledgeBase', k.id, k.name);
  return out;
}

const compassPath = (navDir) => path.join(navDir, 'compass.json');

function load(navDir) {
  const file = compassPath(navDir);
  if (!fs.existsSync(file)) throw new Error(`no compass.json in ${navDir}`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { raw, ...normalize(raw) };
}

// Appends are made to the file as written plus normalization, so a legacy file is upgraded the
// first time a script records into it. A timestamped backup is kept beside it.
function update(navDir, mutate) {
  const file = compassPath(navDir);
  const { raw, compass, changes } = load(navDir);
  if (changes.length) fs.writeFileSync(file.replace(/\.json$/, `.${Date.now()}.bak.json`), `${JSON.stringify(raw, null, 2)}\n`);
  mutate(compass);
  compass.skillVersion = SKILL_VERSION;
  fs.writeFileSync(file, `${JSON.stringify(compass, null, 2)}\n`);
  return compass;
}

function recordCreated(navDir, entry) {
  if (!navDir) return null;
  return update(navDir, (c) => {
    c.created = c.created || [];
    if (!c.created.some((x) => x.id === entry.id)) c.created.push({ at: new Date().toISOString(), ...entry });
  });
}

function recordBuild(navDir, entry) {
  if (!navDir) return null;
  return update(navDir, (c) => {
    c.builds = c.builds || [];
    c.builds.push({ at: new Date().toISOString(), ...entry });
  });
}

module.exports = { SCHEMA, SCHEMA_VERSION, SKILL_VERSION, inferCreated, load, normalize, recordBuild, recordCreated, update, validate };
