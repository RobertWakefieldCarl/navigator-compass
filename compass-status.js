#!/usr/bin/env node
'use strict';

// Where a Navigator run stands, from its compass.json: modes run and not run, builds and their
// rollbacks, open manual steps, what the run created in the org, and whether the file matches
// compass.schema.json. Older shapes are read through the normalizer; --normalize shows the
// conversion and --write applies it (the original is kept as compass.<time>.bak.json).
//
//   node compass-status.js --navigator <LIFECYCLE_DIR/<slug>> [--json]
//   node compass-status.js --navigator <dir> --check                 exit 1 when the file does not validate
//   node compass-status.js --navigator <dir> --normalize [--write]
//   node compass-status.js --navigator <dir> --record <type> --id <id> [--name <name>] [--by <who>] [--permanent]
//   node compass-status.js --navigator <dir> --from-build <build_navigator result .json> [--schema-created]
//
// --record and --from-build add to the created ledger that teardown.js plans from. --from-build
// takes botFlowId, inboundCallFlowId, categoryId and intentIds from a saved build_navigator
// result; the CCA schema is recorded only with --schema-created, since a reused schema was not
// created by this run.

const fs = require('fs');
const path = require('path');
const { parseArgs, readJson } = require('./gc.js');
const state = require('./compass-state.js');

const MODES = ['discover', 'intents', 'slots', 'design', 'interrogate', 'build', 'tune', 'demo', 'overview', 'diagnose', 'monitor', 'teardown'];

const args = parseArgs(process.argv.slice(2));
if (!args.navigator || args.navigator === true) {
  console.error('usage: node compass-status.js --navigator <LIFECYCLE_DIR/<slug>> [--json | --check | --normalize [--write]]');
  process.exit(1);
}
const navDir = path.resolve(args.navigator);
const file = path.join(navDir, 'compass.json');

const TYPES = state.SCHEMA.properties.created.items.properties.type.enum;
const PERMANENT = ['ccaSchema', 'flowOutcome'];
const str = (v) => (v && v !== true ? String(v) : '');
if (args.record || args['from-build']) {
  const entries = [];
  if (args.record) {
    if (!TYPES.includes(args.record) || !str(args.id)) {
      console.error(`--record needs a type (${TYPES.join(', ')}) and --id`);
      process.exit(1);
    }
    entries.push({ type: args.record, id: str(args.id), name: str(args.name), by: str(args.by) || 'manual', permanent: !!args.permanent || PERMANENT.includes(args.record) });
  } else {
    const r = readJson(path.resolve(str(args['from-build'])));
    const b = r.result || r;
    const add = (type, id, name) => { if (id) entries.push({ type, id, name: name || '', by: 'build_navigator', ...(PERMANENT.includes(type) ? { permanent: true } : {}) }); };
    add('botFlow', b.botFlowId, b.botFlowName);
    add('inboundCallFlow', b.inboundCallFlowId, b.inboundCallFlowName);
    add('intentCategory', b.categoryId, b.categoryName);
    const intents = Array.isArray(b.intentIds) ? b.intentIds.map((x) => (typeof x === 'string' ? [x, ''] : [x.id, x.name])) : Object.entries(b.intentIds || {}).map(([name, id]) => [id, name]);
    for (const [id, name] of intents) add('customerIntent', id, name);
    if (args['schema-created']) add('ccaSchema', b.schemaId || (b.cca && b.cca.schemaId), b.schemaName);
    if (!entries.length) { console.error('no botFlowId, inboundCallFlowId, categoryId or intentIds in that file'); process.exit(1); }
  }
  let added = 0;
  state.update(navDir, (c) => {
    c.created = c.created || [];
    for (const e of entries) if (!c.created.some((x) => x.id === e.id)) { c.created.push({ at: new Date().toISOString(), ...e }); added += 1; }
  });
  console.log(`recorded ${added} of ${entries.length} in ${file}${added < entries.length ? ' (the rest were already there)' : ''}`);
  process.exit(0);
}
const { raw, compass, changes } = state.load(navDir);
const rawErrors = state.validate(raw);
const errors = state.validate(compass);

if (args.normalize) {
  if (!changes.length) {
    console.log('compass.json is already in the current shape.');
  } else {
    console.log(`${changes.length} conversion${changes.length === 1 ? '' : 's'}:`);
    for (const c of changes) console.log(`  - ${c}`);
    if (args.write) {
      const backup = file.replace(/\.json$/, `.${Date.now()}.bak.json`);
      fs.writeFileSync(backup, `${JSON.stringify(raw, null, 2)}\n`);
      fs.writeFileSync(file, `${JSON.stringify(compass, null, 2)}\n`);
      console.log(`wrote ${file} (original kept as ${path.basename(backup)})`);
    } else console.log('dry run; add --write to rewrite compass.json');
  }
  if (errors.length) console.log(`\nstill invalid after normalizing:\n  ${errors.join('\n  ')}`);
  process.exit(errors.length ? 1 : 0);
}

const day = (s) => String(s || '').slice(0, 10) || 'date not recorded';
const ran = MODES.filter((m) => compass.modes && compass.modes[m]);
const notRun = MODES.filter((m) => !ran.includes(m) && !['diagnose', 'monitor', 'teardown'].includes(m));
const open = (compass.manualSteps || []).filter((s) => s.status === 'pending');
const ledger = compass.created || [];
const inferred = state.inferCreated(compass).filter((x) => !ledger.some((l) => l.id === x.id));

const report = {
  name: compass.name,
  slug: compass.slug,
  language: compass.language || null,
  skillVersion: raw.skillVersion || null,
  shape: changes.length ? 'legacy' : 'current',
  conversions: changes,
  valid: errors.length === 0,
  errors,
  rawErrors: changes.length ? rawErrors : [],
  modes: Object.fromEntries(ran.map((m) => [m, compass.modes[m].ranAt || null])),
  notRun,
  escalation: (compass.escalation && compass.escalation.decision) || null,
  safety: compass.safety && typeof compass.safety.relevant === 'boolean' ? compass.safety : null,
  builds: compass.builds || [],
  openManualSteps: open,
  created: ledger,
  inferredCreated: inferred,
};

if (args.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`${compass.name} (${compass.slug})${compass.language ? ` · ${compass.language}` : ''}${raw.skillVersion ? ` · written by ${raw.skillVersion}` : ''}`);
  console.log(`shape: ${report.shape}${changes.length ? ` (${changes.length} conversion${changes.length === 1 ? '' : 's'}; run --normalize to see them)` : ''} · ${errors.length ? `${errors.length} schema error${errors.length === 1 ? '' : 's'}` : 'valid'}`);
  console.log(`\nmodes run: ${ran.length ? ran.map((m) => `${m} ${day(compass.modes[m].ranAt)}`).join(', ') : 'none'}`);
  if (notRun.length) console.log(`not run:   ${notRun.join(', ')}`);
  if (!report.escalation) console.log('escalation: not decided (design-build Step 3a)');
  else console.log(`escalation: ${report.escalation}`);
  const sf = report.safety;
  if (!sf) console.log('caller safety: not decided (design-build Step 3b)');
  else if (!sf.relevant) console.log(`caller safety: not in question, no emergency or crisis numbers${sf.why ? ` (${sf.why})` : ''}`);
  else console.log(`caller safety: in question, emergency ${(sf.emergencyNumbers || ['911']).join(' or ') || 'none'}, crisis line ${(sf.crisisNumbers || ['988']).join(' or ') || 'none'}${sf.why ? ` (${sf.why})` : ''}`);
  if (report.builds.length) {
    console.log('\nbuilds:');
    for (const b of report.builds) console.log(`  ${day(b.at)} ${b.how || ''} ${b.fromVersion ? `${b.fromVersion} -> ` : ''}${b.toVersion || ''}${b.rollbackConfig ? `  (rollback: ${b.rollbackConfig})` : ''}`);
  }
  console.log(`\nopen manual steps (${open.length}):`);
  for (const s of open) console.log(`  - ${s.what}${s.sheet ? ` [${s.sheet}]` : ''}`);
  console.log(`\ncreated in the org: ${ledger.length} recorded${inferred.length ? `, ${inferred.length} more inferred from older keys` : ''}`);
  for (const x of [...ledger, ...inferred]) console.log(`  ${x.inferred ? '?' : '-'} ${x.type} ${x.name || ''} ${x.id}${x.permanent ? ' (permanent)' : ''}${x.deletedAt ? ` (deleted ${day(x.deletedAt)})` : ''}`);
  if (errors.length) console.log(`\nschema errors:\n  ${errors.join('\n  ')}`);
}
if (args.check && errors.length) process.exitCode = 1;
