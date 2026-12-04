const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const apex = 'https://nomasoft.dev';
const www = 'https://www.nomasoft.dev';
const resourceFor = (origin) => origin + '/api/mcp';
const issuerForRequest = (request) => new URL(request.url).origin;

function load(path, imports) {
  const source = fs.readFileSync(__dirname + '/../../' + path, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (name in imports) return imports[name];
      throw new Error(`Unexpected import: ${name}`);
    },
    Request,
    Response,
    URL,
    URLSearchParams,
  });
  return exports;
}

test('OAuth discovery names the issuer and resource of the requested host', async () => {
  const oauth = { issuerForRequest, scope: 'crm' };
  const authorization = load('app/.well-known/oauth-authorization-server/route.ts', {
    '@/lib/mcp/oauth': oauth,
  });
  const protectedResource = load(
    'app/.well-known/oauth-protected-resource/api/mcp/route.ts',
    { '@/lib/mcp/oauth': oauth },
  );
  for (const origin of [apex, www]) {
    const metadata = await authorization
      .GET(new Request(origin + '/.well-known/oauth-authorization-server'))
      .json();
    assert.equal(metadata.issuer, origin);
    assert.equal(metadata.authorization_endpoint, origin + '/crm/connect');
    assert.equal(metadata.token_endpoint, origin + '/api/crm/oauth/token');
    const protectedMetadata = await protectedResource
      .GET(new Request(origin + '/.well-known/oauth-protected-resource/api/mcp'))
      .json();
    assert.equal(protectedMetadata.resource, resourceFor(origin));
    assert.deepEqual(Array.from(protectedMetadata.authorization_servers), [origin]);
  }
});

test('OAuth approval reports the issuer matching the requested MCP resource', async () => {
  const client = {
    id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    callback: 'https://claude.ai/api/mcp/auth_callback',
  };
  const approve = load('app/api/crm/oauth/approve/route.ts', {
    'next-auth': {
      getServerSession: async () => ({ user: { email: 'member@example.com' } }),
    },
    '@/lib/crm/next-auth': { authOptions: {} },
    '@/lib/mcp/oauth': {
      resource: resourceFor(apex),
      scope: 'crm',
      getAuthorizationClient: () => client,
      supportedOrigin: (origin) => origin === apex || origin === www,
      issuerForResource: (resource, fallback) =>
        resource === resourceFor(www)
          ? www
          : resource === resourceFor(apex)
            ? apex
            : fallback,
      issuerForRequest,
      grant: async (kind, value) => {
        assert.equal(kind, 'code');
        assert.equal(value.clientId, client.id);
        return 'test-code';
      },
    },
  }).POST;
  for (const origin of [apex, www]) {
    for (const query of [
      new URLSearchParams({ resource: resourceFor(origin) }),
      new URLSearchParams(),
    ]) {
      const response = await approve(
        new Request(origin + '/api/crm/oauth/approve', {
          method: 'POST',
          headers: { Origin: origin },
          body: new URLSearchParams({ request: query.toString(), decision: 'allow' }),
        }),
      );
      assert.equal(response.status, 303);
      const callback = new URL(response.headers.get('location'));
      assert.equal(callback.origin + callback.pathname, client.callback);
      assert.equal(callback.searchParams.get('iss'), origin);
      assert.equal(callback.searchParams.get('code'), 'test-code');
    }
  }
});
