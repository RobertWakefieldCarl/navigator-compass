'use strict';

// Architect flow operations shared by the Navigator Compass scripts.
//
// Two ways to change a flow:
//   - YAML through the Architect jobs API (export, import). Works for ordinary bot flows such as
//     wrappers. The import job matches an existing flow by name and type, saves and publishes.
//   - Configuration JSON (read a version's configuration, save it as a new version, publish).
//     The only route for a Navigator: its Agentic Ask for Intent does not export to YAML.
// The currently published version keeps serving calls until a new one publishes, so a rejected
// save or publish leaves callers unaffected.

const { isUuid, sleep } = require('./gc.js');

async function getFlow(client, flowId) {
  const { body } = await client.request('GET', `/api/v2/flows/${flowId}`);
  return body;
}

// Accepts an id or an exact name (case-insensitive fallback); refuses an ambiguous name.
async function resolveFlow(client, idOrName, type) {
  if (isUuid(idOrName)) return getFlow(client, idOrName);
  const query = { name: idOrName, pageSize: 50 };
  if (type) query.type = type;
  const { body } = await client.request('GET', '/api/v2/flows', { query });
  const entities = (body && body.entities) || [];
  const exact = entities.filter((f) => f.name === idOrName);
  const pool = exact.length ? exact : entities.filter((f) => String(f.name).toLowerCase() === String(idOrName).toLowerCase());
  if (pool.length > 1) throw new Error(`"${idOrName}" matches ${pool.length} flows (${pool.map((f) => `${f.type} ${f.id}`).join(', ')}); pass the id`);
  if (!pool.length) throw new Error(`no ${type || ''} flow named "${idOrName}"`.replace('  ', ' '));
  return getFlow(client, pool[0].id);
}

async function exportFlowYaml(client, flowId) {
  const { body: job } = await client.request('POST', '/api/v2/flows/export/jobs', {
    body: { flows: [{ flow: { id: flowId }, fileName: 'flow-export', exportType: 'Yaml' }] },
  });
  let state = job;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await sleep(2000);
    state = (await client.request('GET', `/api/v2/flows/export/jobs/${job.id}`)).body;
    if (state.status === 'Success' || state.status === 'Failure') break;
  }
  if (state.status !== 'Success' || !state.downloadUrl) {
    const error = new Error(`flow YAML export finished as ${state.status || 'unknown'}`);
    error.details = state;
    throw error;
  }
  const download = await fetch(state.downloadUrl);
  if (!download.ok) throw new Error(`downloading the exported YAML failed with HTTP ${download.status}`);
  return download.text();
}

// Returns the job outcome with every validation message Architect produced; a Failure leaves the
// flow unchanged.
async function importFlowYaml(client, yamlText, { timeoutMs = 15 * 60 * 1000, pollMs = 5000 } = {}) {
  const { body: job } = await client.request('POST', '/api/v2/flows/jobs', { body: {} });
  if (!job || !job.id || !job.presignedUrl) throw new Error('Architect job registration did not return an upload URL');
  const upload = await fetch(job.presignedUrl, { method: 'PUT', headers: job.headers || {}, body: yamlText });
  if (!upload.ok) throw new Error(`uploading the flow YAML failed with HTTP ${upload.status}`);
  const startedAt = Date.now();
  for (;;) {
    const { body: state } = await client.request('GET', `/api/v2/flows/jobs/${job.id}`, { query: { expand: 'messages' } });
    if (state && (state.status === 'Success' || state.status === 'Failure')) {
      return {
        jobId: job.id,
        status: state.status,
        flowId: (state.flow && state.flow.id) || null,
        flowName: (state.flow && state.flow.name) || null,
        messages: (state.messages || []).map((m) => (m.type ? `${m.type}: ${m.text}` : m.text) || null).filter(Boolean),
      };
    }
    if (Date.now() - startedAt > timeoutMs) return { jobId: job.id, status: 'Timeout', flowId: null, messages: ['Architect job did not finish within the timeout'] };
    await sleep(pollMs);
  }
}

async function deleteFlow(client, flowId) {
  await client.request('DELETE', `/api/v2/flows/${flowId}`);
  return { deleted: true, flowId };
}

async function versionConfig(client, flowId, versionId) {
  const { body } = await client.request('GET', `/api/v2/flows/${flowId}/versions/${versionId}/configuration`);
  return body;
}

async function publishedConfig(client, flowId) {
  const flow = await getFlow(client, flowId);
  if (!flow.publishedVersion) throw new Error(`${flow.name} has no published version`);
  return { flow, version: flow.publishedVersion.id, config: await versionConfig(client, flowId, flow.publishedVersion.id) };
}

// The latest saved configuration, which differs from the published one when someone saved in
// Architect without publishing.
async function latestConfig(client, flowId) {
  const { body } = await client.request('GET', `/api/v2/flows/${flowId}/latestconfiguration`);
  return body;
}

// Save a configuration as a new version and publish it. Returns { from, to, savedId }.
// Publishing assigns the next version number, so success is the published version changing.
async function publishConfig(client, flowId, config, { tries = 30, pollMs = 3000, log = () => {} } = {}) {
  const before = await getFlow(client, flowId);
  const from = before.publishedVersion && before.publishedVersion.id;
  if (before.locked && before.lockedUser) log(`flow is checked out by ${before.lockedUser.name || before.lockedUser.id}; saving over that checkout`);
  if (!before.locked) await client.request('POST', '/api/v2/flows/actions/checkout', { query: { flow: flowId } });

  let saved;
  try {
    ({ body: saved } = await client.request('POST', `/api/v2/flows/${flowId}/versions`, { body: config }));
  } catch (e) {
    await client.request('POST', '/api/v2/flows/actions/checkin', { query: { flow: flowId } }).catch(() => {});
    e.message = `save rejected: ${e.message}`;
    throw e;
  }
  log(`saved as ${saved.id}`);
  await client.request('POST', '/api/v2/flows/actions/publish', { query: { flow: flowId, version: saved.id } });
  let now = from;
  let flow = before;
  for (let i = 0; i < tries && now === from; i += 1) {
    await sleep(pollMs);
    flow = await getFlow(client, flowId);
    now = flow.publishedVersion && flow.publishedVersion.id;
  }
  if (now === from) {
    const error = new Error(`the new version did not publish within ${Math.round((tries * pollMs) / 1000)} s; ${from} is still live. Open the flow in Architect to see its validation errors`);
    error.details = { savedId: saved.id, currentOperation: flow.currentOperation || null };
    throw error;
  }
  return { from, to: now, savedId: saved.id };
}

// A Navigator is a bot flow whose configuration holds an Agentic Ask for Intent; it cannot be
// exported to YAML, so an export failure on a bot flow is usually this.
async function isNavigatorFlow(client, flowId) {
  try {
    const { config } = await publishedConfig(client, flowId);
    return !!((config.botFlowSettings && config.botFlowSettings.navigatorVirtualAgentEnabled)
      || (config.flowSequenceItemList || []).some((s) => (s.actionList || []).some((a) => a.__type === 'AgenticAskForIntentAction')));
  } catch {
    return false;
  }
}

// What uses an object, from Architect dependency tracking (for example the inbound call flow that
// calls a Navigator, or the Navigator that calls a wrapper).
async function consumers(client, id, objectType) {
  const { body } = await client.request('GET', '/api/v2/architect/dependencytracking/consumingresources', { query: { id, objectType, pageSize: 100 } });
  const seen = new Map();
  for (const e of (body && body.entities) || []) if (!seen.has(e.id)) seen.set(e.id, { id: e.id, name: e.name, type: e.type });
  return [...seen.values()];
}

module.exports = { consumers, deleteFlow, exportFlowYaml, getFlow, importFlowYaml, isNavigatorFlow, latestConfig, publishConfig, publishedConfig, resolveFlow, versionConfig };
