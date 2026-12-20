'use strict';

// Binds a Navigator's CCA schema to each routed AVA's Start Context (InputData), adds the
// START CONTEXT and confirm-before-use instructions, and publishes a ProductionReady version.
// Published Start Context is append-only: new properties can be added to an AVA that is already
// ProductionReady, but an existing property cannot be removed, renamed or retyped, and its alias
// type cannot be renamed. This script only ever appends; a field already bound is left alone.
//
//   node bind-start-context.js --plan <bind-plan.json>            dry run
//   node bind-start-context.js --plan <bind-plan.json> --apply    create, publish, sync design-artifact.json
//
// bind-plan.json:
//   { "schemaId": "<cca schema id>",
//     "lifecycleDir": "<workspace>/.ava-lifecycle",
//     "routingLabel": "the Workforce Services routing assistant",
//     "assistantDescriptor": "Workforce Services' automated assistant",
//     "fields": { "<cca field>": { "property": "program_mentioned", "alias": "CtxProgramMentioned",
//                                  "type": "string", "description": "... Caller-stated." } },
//     "avas": [ { "slug": "...", "id": "...", "fields": ["caller_request", "program"] } ] }
//
// Results are written after every AVA to bind-result.json beside the plan. A rerun after a
// failure resumes: an AVA whose latest saved version already carries every planned property is
// published if it is still a Draft and skipped if it is not.

const fs = require('fs');
const path = require('path');
const { parseArgs, makeClient, sleep } = require('./gc.js');

const args = parseArgs(process.argv.slice(2));
if (!args.plan) {
  console.error('usage: node bind-start-context.js --plan <bind-plan.json> [--apply]');
  process.exit(1);
}
const planPath = path.resolve(args.plan);
const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
const APPLY = !!args.apply;
const resultPath = path.join(path.dirname(planPath), APPLY ? 'bind-result.json' : 'bind-dry-run.json');

const problems = [];
for (const [cca, f] of Object.entries(plan.fields || {})) {
  if (!/_/.test(f.property)) problems.push(`${cca}: property ${f.property} must contain an underscore`);
  if (/^\d|\d$/.test(f.property)) problems.push(`${cca}: property ${f.property} must not start or end with a digit`);
  if (!['string', 'integer', 'number', 'boolean'].includes(f.type)) problems.push(`${cca}: type ${f.type} cannot bind`);
  if (/\+?1?\s?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.test(f.description || '')) problems.push(`${cca}: description contains an example phone number; the model reuses example values as data`);
}
for (const ava of plan.avas || []) {
  for (const f of ava.fields) if (!plan.fields[f]) problems.push(`${ava.slug}: field ${f} is not in plan.fields`);
}
if (!plan.schemaId) problems.push('schemaId is required');
if (problems.length) {
  console.error(`plan rejected:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

const unwrap = (r) => (r && r.body ? r.body : r);

function stripSelfUris(node) {
  if (Array.isArray(node)) return node.map(stripSelfUris);
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).filter(([k]) => k !== 'selfUri').map(([k, v]) => [k, stripSelfUris(v)]));
  }
  return node;
}

const ccaTarget = (p) => (p.targets || []).find((t) => t.type === 'CustomConversationAttributes' && t.target);
const isOurs = (i) => i.startsWith('START CONTEXT:') || i.startsWith('Start context may also carry');
const plannedProps = (ava) => ava.fields.map((cca) => plan.fields[cca].property);
const carriesAll = (def, ava) => {
  const inputData = (def.types || []).find((t) => t.name === 'InputData');
  const have = new Set(((inputData && inputData.properties) || []).map((p) => p.name));
  return plannedProps(ava).every((p) => have.has(p));
};

function bind(definition, ava) {
  const def = stripSelfUris(definition);
  let inputData = def.types.find((t) => t.name === 'InputData');
  if (!inputData) {
    inputData = { name: 'InputData', direction: 'AgentInput', type: 'object', properties: [] };
    def.types.push(inputData);
  }
  const persona = (def.role.match(/You are (\w+)/) || [])[1] || 'the assistant';
  const props = [];
  for (const cca of ava.fields) {
    const { property, alias, type, description } = plan.fields[cca];
    const have = inputData.properties.find((p) => p.name === property);
    if (have) {
      const t = ccaTarget(have);
      if (!t || t.target.id !== plan.schemaId || t.target.name !== cca) throw new Error(`${ava.slug}: start context ${property} already exists for something else; published properties cannot be renamed, so choose another property name`);
      continue;
    }
    if (def.types.some((t) => t.name === alias)) throw new Error(`${ava.slug}: type ${alias} already exists`);
    def.types.splice(def.types.indexOf(inputData), 0, { name: alias, description, type, userUtteranceSubstring: false });
    props.push({
      name: property, type: alias, required: false, description,
      targets: [{ type: 'Request' }, { type: 'CustomConversationAttributes', target: { id: plan.schemaId, name: cca } }],
    });
  }
  inputData.properties.push(...props);

  // The instructions describe every field bound to this schema, so they are rewritten whenever one is added.
  const bound = inputData.properties.filter((p) => { const t = ccaTarget(p); return t && t.target.id === plan.schemaId; });
  const existing = inputData.properties.filter((p) => !bound.includes(p)).map((p) => p.name);
  const routing = plan.routingLabel || 'the routing assistant';
  const request = bound.find((p) => ccaTarget(p).target.name === 'caller_request');
  const extra = bound.filter((p) => p !== request).map((p) => p.name);
  const list = extra.length > 1 ? `${extra.slice(0, -1).join(', ')} and ${extra[extra.length - 1]}` : extra[0];
  const added = [];
  if (request) {
    added.push(`START CONTEXT: When ${request.name} is supplied in start context, the caller already told ${routing} what they need. Don't greet them again, don't ask what they need and don't make them repeat it. Say in one short sentence that you're ${persona}, ${plan.assistantDescriptor || 'the automated assistant'}, then act on ${request.name} straight away.`);
  }
  if (extra.length) {
    added.push(`${request ? '' : 'START CONTEXT: '}Start context may also carry ${list}. These are what the caller told ${routing} and are not verified. Use one to skip a question only after confirming it in a few words. Never pass one of these values into a tool without that confirmation, and never treat it as a verified record; identity and account details still come from verification and your tools.${existing.length ? ` This rule does not change how you use ${existing.join(', ')}.` : ''}`);
  }
  const rewritten = def.instructions.some(isOurs);
  def.instructions = def.instructions.filter((i) => !isOurs(i));
  if (def.instructions.length + added.length > 50) throw new Error(`${ava.slug}: would exceed 50 instructions`);
  def.instructions.splice(1, 0, ...added);
  return { def, persona, props: props.map((p) => p.name), existing, rewritten };
}

async function publish(client, base, version) {
  const job = unwrap(await client.request('POST', `${base}/versions/${version}/jobs`, { body: { virtualAgentVersion: { status: 'ProductionReady' } } }));
  let status = job.status;
  for (let i = 0; i < 45 && status !== 'Succeeded' && status !== 'Failed'; i += 1) {
    await sleep(4000);
    status = unwrap(await client.request('GET', `${base}/versions/${version}/jobs/${job.id}`)).status;
  }
  return status;
}

(async () => {
  const { client } = makeClient(args);
  const results = [];
  const record = (r) => { results.push(r); fs.writeFileSync(resultPath, `${JSON.stringify(results, null, 2)}\n`); };

  for (const ava of plan.avas) {
    const base = `/api/v2/agentic/virtualagents/${ava.id}`;
    const agent = unwrap(await client.request('GET', base));
    const current = unwrap(await client.request('GET', `${base}/versions/${agent.latestSavedVersion.version}`));

    if (carriesAll(current.definition, ava)) {
      if (current.status !== 'Draft') { console.log(`${agent.name}: ${current.version} already bound (${current.status}); skipped`); record({ slug: ava.slug, id: ava.id, version: String(current.version), status: current.status, skipped: true }); continue; }
      if (!APPLY) { console.log(`${agent.name}: ${current.version} is a bound Draft; --apply publishes it`); record({ slug: ava.slug, id: ava.id, resume: String(current.version) }); continue; }
      const status = await publish(client, base, current.version);
      console.log(`${agent.name}: resumed Draft ${current.version}, publish ${status}`);
      record({ slug: ava.slug, id: ava.id, version: String(current.version), status, resumed: true });
      if (status !== 'Succeeded') throw new Error(`${ava.slug}: publish ${status}`);
      continue;
    }

    const { def, persona, props, existing, rewritten } = bind(current.definition, ava);
    console.log(`${agent.name}: latest ${current.version} (${current.status}); persona ${persona}; kept ${existing.join(', ') || 'none'}; added ${props.join(', ')}; instructions ${current.definition.instructions.length} -> ${def.instructions.length}${rewritten ? ' (START CONTEXT instructions rewritten)' : ''}`);
    if (!APPLY) { record({ slug: ava.slug, id: ava.id, from: String(current.version), props }); continue; }

    const created = unwrap(await client.request('POST', `${base}/versions`, { body: { definition: def } }));
    const version = String(created.version);
    const status = await publish(client, base, version);
    const live = unwrap(await client.request('GET', `${base}/versions/${version}`));
    console.log(`  -> version ${version} publish ${status}, status ${live.status}`);
    record({ slug: ava.slug, id: ava.id, from: String(current.version), version, status: live.status, props });
    if (status !== 'Succeeded') throw new Error(`${ava.slug}: publish ${status}`);

    const artifactPath = path.join(plan.lifecycleDir || '', ava.slug, 'design-artifact.json');
    if (plan.lifecycleDir && fs.existsSync(artifactPath)) {
      const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
      artifact.definition = stripSelfUris(live.definition);
      artifact._meta = { ...artifact._meta, gc_version: version, gc_status: live.status, cca_schema: plan.schemaId, cca_bound: props, synced: new Date().toISOString() };
      fs.writeFileSync(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`);
    }
  }
  console.log(`results: ${resultPath}`);
})().catch((e) => {
  console.error('FAILED:', e.status || '', e.message, JSON.stringify(e.details || e.body || '').slice(0, 2000));
  process.exitCode = 1;
});
