'use strict';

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

module.exports = { makeClient, orgIdentity, parseArgs, sleep };
