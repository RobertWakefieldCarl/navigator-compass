#!/usr/bin/env node
'use strict';

// Gated queue step for a Navigator's escalations: reuse an exact-name match, otherwise create the
// queue under the name the user approved. Dry run unless --apply. Never creates a queue the user
// has not named; a new queue has no members until someone adds agents.
//
//   node ensure-queue.js --name "<queue>" [--description "..."] [--division "<name|id>"]
//                        [--apply] [--navigator <LIFECYCLE_DIR/<slug>>] [--out <result.json>]
//
// --navigator records the queue in compass.json (escalation.queue, and the created ledger when
// this run made it).

const path = require('path');
const { describeError, isUuid, makeClient, parseArgs, writeJson } = require('./gc.js');
const state = require('./compass-state.js');

const args = parseArgs(process.argv.slice(2));
if (!args.name || args.name === true) {
  console.error('usage: node ensure-queue.js --name "<queue>" [--description "..."] [--division "<name|id>"] [--apply] [--navigator <dir>]');
  process.exit(1);
}
const NAME = String(args.name).trim();

async function division(client) {
  if (!args.division || args.division === true) return null;
  if (isUuid(args.division)) return { id: args.division };
  const { body } = await client.request('GET', '/api/v2/authorization/divisions', { query: { name: args.division, pageSize: 100 } });
  const hit = (body.entities || []).filter((d) => d.name === args.division);
  if (hit.length !== 1) throw new Error(`division "${args.division}" matches ${hit.length}; pass its id`);
  return { id: hit[0].id };
}

(async () => {
  const { client } = makeClient(args);
  const { body } = await client.request('GET', '/api/v2/routing/queues', { query: { name: NAME, pageSize: 100 } });
  const exact = (body.entities || []).filter((q) => q.name === NAME);
  const near = (body.entities || []).filter((q) => q.name !== NAME && q.name.toLowerCase() === NAME.toLowerCase());
  if (exact.length > 1) throw new Error(`${exact.length} queues are named "${NAME}"; resolve by hand`);
  let result;
  if (exact.length === 1) {
    const q = exact[0];
    console.log(`reuse: ${q.name} ${q.id} (division ${q.division && q.division.name}, ${q.memberCount ?? '?'} members)`);
    result = { action: 'reused', id: q.id, name: q.name, members: q.memberCount ?? null };
  } else {
    if (near.length) console.log(`note: ${near.map((q) => `"${q.name}"`).join(', ')} differ only in case; reuse one by passing its exact name`);
    if (!args.apply) {
      console.log(`no queue named "${NAME}"; would create it (pass --apply)`);
      return;
    }
    const payload = { name: NAME, description: args.description && args.description !== true ? String(args.description) : undefined };
    const div = await division(client);
    if (div) payload.division = div;
    const created = (await client.request('POST', '/api/v2/routing/queues', { body: payload })).body;
    console.log(`created: ${created.name} ${created.id} (division ${created.division && created.division.name}); it has no members yet`);
    result = { action: 'created', id: created.id, name: created.name, division: created.division && created.division.name };
  }
  if (args.out && args.out !== true) writeJson(path.resolve(args.out), result);
  if (args.navigator && args.navigator !== true) {
    const dir = path.resolve(args.navigator);
    state.update(dir, (c) => {
      c.escalation = c.escalation || {};
      c.escalation.queue = { id: result.id, name: result.name, createdByRun: result.action === 'created' };
    });
    if (result.action === 'created') state.recordCreated(dir, { type: 'queue', id: result.id, name: result.name, by: 'ensure-queue.js' });
    console.log('recorded in compass.json');
  }
})().catch((e) => {
  console.error(`ensure-queue: ${describeError(e)}`);
  process.exitCode = 1;
});
