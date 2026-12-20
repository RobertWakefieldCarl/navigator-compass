'use strict';

const fs = require('fs');
const path = require('path');
const { resolveMcpCredentials } = require('./mcp-credentials.js');
const { resolveTarget } = require('./regions.js');
const { GenesysClient } = require('./genesys-client.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function makeClient(args = {}) {
  const credentials = resolveMcpCredentials({ configPath: args['mcp-config'] });
  const region = resolveTarget(credentials, args.region);
  const client = new GenesysClient({
    region,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    sleep,
  });
  return { client, region, serverKey: credentials.serverKey };
}

async function orgIdentity(client) {
  const { body } = await client.request('GET', '/api/v2/organizations/me');
  return { orgId: body.id, orgName: body.name, thirdPartyOrgName: body.thirdPartyOrgName || null };
}

// Pages a list endpoint whether it numbers its pages (pageCount) or hands back a cursor in nextUri.
async function pageAll(client, apiPath, query = {}, { pageSize = 100, cap = 50 } = {}) {
  const out = [];
  let q = { ...query, pageSize };
  for (let page = 1; page <= cap; page += 1) {
    const { body } = await client.request('GET', apiPath, { query: q });
    out.push(...((body && body.entities) || []));
    if (body && body.pageCount !== undefined) {
      if (page >= body.pageCount) break;
      q = { ...query, pageSize, pageNumber: page + 1 };
    } else if (body && body.nextUri) {
      const next = Object.fromEntries(new URLSearchParams(String(body.nextUri).split('?')[1] || ''));
      if (!Object.keys(next).length) break;
      q = { ...query, pageSize, ...next };
    } else break;
  }
  return out;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s));
const describeError = (e) => {
  const extra = e.details || e.body;
  return `${e.status || ''} ${e.message}${extra ? ` ${JSON.stringify(extra).slice(0, 1500)}` : ''}`.trim();
};

module.exports = { describeError, isUuid, makeClient, orgIdentity, pageAll, parseArgs, readJson, sleep, slugify, writeJson };
