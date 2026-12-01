const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const apex = 'https://nomasoft.dev';
const www = 'https://www.nomasoft.dev';
const supportedOrigin = (origin) => origin === apex || origin === www;

function route(path, imports) {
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
  });
  return exports.POST;
}

test('CRM approval accepts both NomaSoft page origins and rejects foreign origins', async () => {
  const post = route('app/api/crm/oauth/approve/route.ts', {
    'next-auth': { getServerSession: async () => null },
    '@/lib/crm/next-auth': { authOptions: {} },
    '@/lib/mcp/oauth': { issuer: apex, supportedOrigin },
  });
  for (const [origin, expected] of [
    [apex, 401],
    [www, 401],
    ['https://other.example', 403],
  ]) {
    const request = new Request(www + '/api/crm/oauth/approve', {
      method: 'POST',
      headers: { Origin: origin },
    });
    assert.equal((await post(request)).status, expected, origin);
  }
});

test('MCP accepts both NomaSoft origins and rejects foreign origins', async () => {
  const post = route('app/api/mcp/route.ts', {
    '@/lib/mcp/tools': { crmTools: [] },
    '@/lib/mcp/oauth': {
      issuerForRequest: (request) => new URL(request.url).origin,
      supportedOrigin,
      authorized: async () => false,
    },
    'zod/v4': { ZodError: class ZodError extends Error {} },
  });
  for (const [origin, expected] of [
    [apex, 401],
    [www, 401],
    ['https://other.example', 403],
  ]) {
    const request = new Request(www + '/api/mcp', {
      method: 'POST',
      headers: { Origin: origin },
    });
    assert.equal((await post(request)).status, expected, origin);
  }
});
