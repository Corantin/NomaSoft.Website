const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const file = __dirname + '/../../app/api/crm/oauth/token/route.ts';
const source = fs.readFileSync(file, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const apexResource = 'https://crm.example/api/mcp';
const legacyResource = 'https://www.crm.example/api/mcp';
const claude = {
  id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  callback: 'https://claude.ai/api/mcp/auth_callback',
};

test('OAuth authorization accepts only the two NomaSoft MCP resource URLs', () => {
  const oauthSource = fs.readFileSync(__dirname + '/../../lib/mcp/oauth.ts', 'utf8');
  const oauthCompiled = ts.transpileModule(oauthSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(oauthCompiled, {
    exports,
    require(name) {
      if (name === 'server-only') return {};
      if (name === 'node:crypto') return require('node:crypto');
      if (name === '@/lib/crm/redis') return { redisCommand: async () => null };
      if (name === '@/lib/crm/identity') return { members: new Map() };
      throw new Error(`Unexpected import: ${name}`);
    },
    process: { env: {} },
    URL,
  });
  const query = new URLSearchParams({
    client_id: exports.chatgptClient.id,
    redirect_uri: exports.chatgptClient.callback,
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: 'v'.repeat(43),
    scope: 'crm',
  });
  assert.equal(exports.getAuthorizationClient(query).name, 'ChatGPT');
  query.set('resource', exports.resource);
  assert.equal(exports.getAuthorizationClient(query).name, 'ChatGPT');
  query.set('resource', exports.legacyResource);
  assert.equal(exports.getAuthorizationClient(query).name, 'ChatGPT');
  query.set('client_id', claude.id);
  assert.equal(exports.getAuthorizationClient(query), undefined);
  query.set('redirect_uri', claude.callback);
  assert.equal(exports.getAuthorizationClient(query).name, 'Claude');
  query.set('resource', 'https://other.example/api/mcp');
  assert.equal(exports.getAuthorizationClient(query), undefined);
  assert.equal(exports.supportedOrigin(exports.issuer), true);
  assert.equal(exports.supportedOrigin(exports.legacyOrigin), true);
  assert.equal(exports.supportedOrigin('https://other.example'), false);
  assert.equal(exports.issuerForResource(exports.resource), exports.issuer);
  assert.equal(exports.issuerForResource(exports.legacyResource), exports.legacyOrigin);
  assert.equal(
    exports.issuerForResource(null, exports.legacyOrigin),
    exports.legacyOrigin,
  );
  assert.equal(
    exports.issuerForRequest({ url: exports.legacyResource, headers: new Headers() }),
    exports.legacyOrigin,
  );
  assert.equal(
    exports.issuerForRequest({
      url: 'http://localhost:3210/.well-known/oauth-authorization-server',
      headers: new Headers({ host: 'www.nomasoft.dev' }),
    }),
    exports.legacyOrigin,
  );
});

test('OAuth refresh rotates tokens and renews the 30-day inactivity window', async () => {
  const month = 30 * 86400;
  let now = 1_800_000_000_000;
  let sequence = 0;
  const values = new Map();
  const grant = async (kind, value, seconds) => {
    const token = `${kind}-${++sequence}`;
    values.set(token, { kind, value, expires: now + seconds * 1000 });
    return token;
  };
  const lookup = async (kind, token, consume = false) => {
    const item = values.get(token);
    if (!item || item.kind !== kind || item.expires <= now) return null;
    if (consume) values.delete(token);
    return item.value;
  };
  const exports = {};
  const chatgptClient = { id: 'client', callback: 'https://client.example/callback' };
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === '@/lib/mcp/oauth')
        return {
          chatgptClient,
          getOAuthClient: (id) => [chatgptClient, claude].find((client) => client.id === id),
          resource: apexResource,
          supportedResource: (value) =>
            value === apexResource || value === legacyResource,
          scope: 'crm',
          digest: () => 'challenge',
          grant,
          lookup,
        };
      if (name === '@/lib/crm/identity')
        return { members: new Map([['member@example.com', 'Member']]), MONTH: month };
      throw new Error(`Unexpected import: ${name}`);
    },
    Date: { now: () => now },
    Request,
    Response,
  });
  const post = async (fields) => {
    const request = new Request('https://crm.example/api/crm/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: 'client', ...fields }),
    });
    const response = await exports.POST(request);
    return { response, body: await response.json() };
  };

  const code = await grant(
    'code',
    {
      email: 'member@example.com',
      challenge: 'challenge',
    },
    180,
  );
  const first = await post({
    grant_type: 'authorization_code',
    code,
    code_verifier: 'v'.repeat(43),
    redirect_uri: 'https://client.example/callback',
  });
  assert.equal(first.response.status, 200);
  assert.equal(first.body.expires_in, 900);
  assert.equal(values.get(first.body.refresh_token).expires, now + month * 1000);
  assert.equal(values.get(first.body.access_token).value.resource, apexResource);

  now += 29 * 86400000;
  const second = await post({
    grant_type: 'refresh_token',
    refresh_token: first.body.refresh_token,
  });
  assert.equal(second.response.status, 200);
  assert.notEqual(second.body.refresh_token, first.body.refresh_token);
  assert.equal(values.get(second.body.refresh_token).expires, now + month * 1000);
  assert.equal(
    (
      await post({
        grant_type: 'refresh_token',
        refresh_token: first.body.refresh_token,
      })
    ).response.status,
    400,
  );

  now += 2 * 86400000; // Past the original 30-day authorization deadline.
  const third = await post({
    grant_type: 'refresh_token',
    refresh_token: second.body.refresh_token,
  });
  assert.equal(third.response.status, 200);

  now += 30 * 86400000 + 1; // Inactive connections still expire.
  assert.equal(
    (
      await post({
        grant_type: 'refresh_token',
        refresh_token: third.body.refresh_token,
      })
    ).response.status,
    400,
  );

  const legacyCode = await grant(
    'code',
    { email: 'member@example.com', resource: legacyResource, challenge: 'challenge' },
    180,
  );
  const legacy = await post({
    grant_type: 'authorization_code',
    code: legacyCode,
    code_verifier: 'v'.repeat(43),
    redirect_uri: 'https://client.example/callback',
    resource: legacyResource,
  });
  assert.equal(legacy.response.status, 200);
  assert.equal(values.get(legacy.body.access_token).value.resource, legacyResource);
  assert.equal(values.get(legacy.body.refresh_token).value.resource, legacyResource);
  const legacyRenewed = await post({
    grant_type: 'refresh_token',
    refresh_token: legacy.body.refresh_token,
    resource: legacyResource,
  });
  assert.equal(legacyRenewed.response.status, 200);
  assert.equal(
    values.get(legacyRenewed.body.access_token).value.resource,
    legacyResource,
  );

  const mismatchCode = await grant(
    'code',
    { email: 'member@example.com', resource: legacyResource, challenge: 'challenge' },
    180,
  );
  assert.equal(
    (
      await post({
        grant_type: 'authorization_code',
        code: mismatchCode,
        code_verifier: 'v'.repeat(43),
        redirect_uri: 'https://client.example/callback',
        resource: apexResource,
      })
    ).response.status,
    400,
  );
  assert.equal(
    (
      await post({
        grant_type: 'refresh_token',
        refresh_token: legacyRenewed.body.refresh_token,
        resource: apexResource,
      })
    ).response.status,
    400,
  );

  const oldRefresh = await grant(
    'refresh',
    { email: 'member@example.com', until: now + month * 1000 },
    month,
  );
  const migrated = await post({
    grant_type: 'refresh_token',
    refresh_token: oldRefresh,
    resource: legacyResource,
  });
  assert.equal(migrated.response.status, 200);
  assert.equal(values.get(migrated.body.access_token).value.resource, legacyResource);
  assert.equal(values.get(migrated.body.refresh_token).value.resource, legacyResource);

  const claudeCode = await grant(
    'code',
    { email: 'member@example.com', clientId: claude.id, challenge: 'challenge' },
    180,
  );
  const claudeExchange = {
    grant_type: 'authorization_code',
    code: claudeCode,
    code_verifier: 'v'.repeat(43),
  };
  assert.equal(
    (await post({ ...claudeExchange, redirect_uri: chatgptClient.callback })).response.status,
    400,
  );
  const claudeConnection = await post({
    ...claudeExchange,
    client_id: claude.id,
    redirect_uri: claude.callback,
  });
  assert.equal(claudeConnection.response.status, 200);
  const claudeRefresh = {
    grant_type: 'refresh_token',
    refresh_token: claudeConnection.body.refresh_token,
  };
  assert.equal((await post(claudeRefresh)).response.status, 400);
  const claudeRenewal = await post({ ...claudeRefresh, client_id: claude.id });
  assert.equal(claudeRenewal.response.status, 200);
  assert.equal(values.get(claudeRenewal.body.refresh_token).value.clientId, claude.id);
});
