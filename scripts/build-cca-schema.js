'use strict';

// Builds a Conversation Custom Attributes schema from a spec and, with --create, creates it.
// A schema cannot be deleted once created, so --create refuses when one with the same title
// already exists and never creates a second.
//
//   node build-cca-schema.js --spec <spec.json> [--out <dir>]            write <slug>.schema.json only
//   node build-cca-schema.js --spec <spec.json> [--out <dir>] --create   also create it in the org
//
// spec.json:
//   { "title": "...", "description": "...",
//     "fields": [ { "name": "household_size", "type": "integer", "title": "Household size",
//                   "description": "... Caller-stated only.", "maximum": 30 } ] }
// type is string | integer | number | boolean. string takes maxLength (default 200);
// integer and number need maximum (the API rejects a number without one).

const fs = require('fs');
const path = require('path');
const { parseArgs, makeClient } = require('./lib/gc.js');

const args = parseArgs(process.argv.slice(2));
if (!args.spec) {
  console.error('usage: node build-cca-schema.js --spec <spec.json> [--out <dir>] [--create]');
  process.exit(1);
}
const specPath = path.resolve(args.spec);
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const outDir = path.resolve(args.out || path.dirname(specPath));

const problems = [];
if (!spec.title) problems.push('title is required');
if (!spec.description || spec.description.length > 200) problems.push(`schema description must be 1-200 characters (is ${(spec.description || '').length})`);
const seen = new Set();
for (const f of spec.fields || []) {
  if (seen.has(f.name)) problems.push(`${f.name}: duplicate field name`);
  seen.add(f.name);
  if (!['string', 'integer', 'number', 'boolean'].includes(f.type)) {
    problems.push(`${f.name}: type ${f.type} is not supported${f.type === 'date' ? ' (date attributes cannot bind to AVA inputs)' : ''}`);
  }
  if (!f.description || f.description.length > 200) problems.push(`${f.name}: description must be 1-200 characters (is ${(f.description || '').length})`);
  if ((f.type === 'integer' || f.type === 'number') && !(Number(f.maximum) > 0)) problems.push(`${f.name}: ${f.type} needs a maximum`);
}
if (!(spec.fields || []).length) problems.push('fields is empty');
if (problems.length) {
  console.error(`spec rejected:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

const field = (f) => {
  const base = { title: f.title || f.name, description: f.description, allOf: [{ $ref: `#/definitions/${f.type}` }] };
  if (f.type === 'string') return { ...base, minLength: 0, maxLength: f.maxLength || 200 };
  if (f.type === 'integer' || f.type === 'number') return { ...base, minimum: f.minimum || 0, maximum: f.maximum };
  return base;
};
const coretype = (type, title, description) => ({ title, description, type, selfUri: `/api/v2/conversations/customattributes/schemas/coretypes/${type}` });
const jsonSchema = {
  $schema: 'http://json-schema.org/draft-04/schema#',
  title: spec.title,
  description: spec.description,
  properties: Object.fromEntries(spec.fields.map((f) => [f.name, field(f)])),
  definitions: {
    string: coretype('string', 'String', 'A text value'),
    integer: coretype('integer', 'Integer', 'An integer'),
    number: coretype('number', 'Number', 'A decimal number'),
    boolean: coretype('boolean', 'Boolean', 'Represents a selection toggle that can be either true or false'),
  },
};

const slug = spec.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const out = path.join(outDir, `${slug}.schema.json`);
fs.writeFileSync(out, `${JSON.stringify(jsonSchema, null, 2)}\n`);
console.log(`wrote ${out}: ${spec.fields.length} optional fields`);

const pii = spec.fields.filter((f) => /phone|mobile|email|address|zip|income|ssn|birth|dob/i.test(f.name)).map((f) => f.name);
if (pii.length) console.log(`PII: ${pii.join(', ')} are visible to anyone with conversation-detail access, and the schema cannot be deleted.`);
const flagged = spec.fields.filter((f) => f.type === 'boolean' || f.type === 'number' || /case|claim|account|calling_for|status|verified|eligib/i.test(f.name)).map((f) => f.name);
if (flagged.length) console.log(`Classifier-fill risk: ${flagged.join(', ')}. Say "caller-stated, unverified" in each description and confirm before use.`);

if (args.create) {
  (async () => {
    const { client } = makeClient(args);
    const found = [];
    for (let pageNumber = 1; ; pageNumber += 1) {
      const { body } = await client.request('GET', '/api/v2/conversations/customattributes/schemas', { query: { pageSize: 100, pageNumber } });
      found.push(...(body.entities || []));
      if (!body.pageCount || pageNumber >= body.pageCount) break;
    }
    const existing = found.find((s) => (s.jsonSchema && s.jsonSchema.title) === spec.title || s.name === spec.title);
    const record = path.join(outDir, 'schema.created.json');
    if (existing) {
      console.log(`already exists: ${existing.id}; not creating another (schemas cannot be deleted)`);
      fs.writeFileSync(record, `${JSON.stringify(existing, null, 2)}\n`);
      return;
    }
    const { body: created } = await client.request('POST', '/api/v2/conversations/customattributes/schemas', { body: jsonSchema });
    fs.writeFileSync(record, `${JSON.stringify(created, null, 2)}\n`);
    console.log(`created ${created.id} version ${created.version} enabled ${created.enabled}`);
  })().catch((e) => {
    console.error('FAILED:', e.status || '', e.message, JSON.stringify(e.details || e.body || '').slice(0, 1500));
    process.exitCode = 1;
  });
}
