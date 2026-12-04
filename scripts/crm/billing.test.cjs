const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const ts = require('typescript');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(path, dependencies = {}) {
  const source = readFileSync(resolve(__dirname, '../..', path), 'utf8');
  const exports = {};
  new Function(
    'require',
    'exports',
    ts.transpile(source, {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    }),
  )((name) => (name in dependencies ? dependencies[name] : require(name)), exports);
  return exports;
}

const admin = 'corantin.noll@gmail.com';
const nonAdmin = 'kevinmansour@hotmail.com';
const project = '11111111-1111-4111-8111-111111111111';
const requestId = '11111111-1111-4111-8111-111111111112';

function fixture() {
  const model = load('lib/crm/billing-model.ts');
  const identity = load('lib/crm/identity.ts', {
    'server-only': {},
    '@/content/site.json': {},
    './email-template': {},
    './redis-auth': {},
  });
  let raw = '';
  const state = { entries: [{ id: 'work-1', engagementId: project, minutes: 1440 }] };
  const billing = load('lib/crm/billing-store.ts', {
    'server-only': {},
    './billing-model': model,
    './identity': identity,
    './model': { coveredMinutesByEntry: () => new Map() },
    './board-store': {
      crmRecords: async () => ({
        customers: [],
        charges: [],
        payments: [],
        engagements: [{ id: project, model: 'Hourly', hourlyRateCents: 7000 }],
      }),
    },
    './hours': { readTrackedHours: async () => state.entries },
    './redis': {
      redisCommand: async ([command, , , , previous, next]) => {
        if (command === 'GET') return raw;
        if (previous !== raw) return 0;
        raw = next;
        return 1;
      },
    },
  });
  const profile = {
    ...model.defaultIssuer('nomasoft-inc'),
    address: '123 rue Principale, Montréal, QC',
    billingEmail: 'invoice@example.com',
    incorporatedOn: '2020-01-01',
    neq: '1234567890',
    paymentInstructions: 'Paiement par virement',
    gst: { status: 'registered', number: '123456789RT0001', effectiveOn: '2020-01-01' },
    qst: { status: 'registered', number: '1234567890TQ0001', effectiveOn: '2020-01-01' },
  };
  const update = { issuer: 'nomasoft-inc', revision: '', profile };
  const issue = {
    issuer: 'nomasoft-inc',
    requestId,
    project,
    expectedSubtotalCents: 168000,
    customerName: 'Example client',
    customerAddress: 'Montréal, Québec',
    servicePeriod: 'Décembre',
    taxTreatment: 'quebec-standard',
    sources: ['work-1'],
  };
  function makeInvoiceLegacy() {
    const stored = JSON.parse(raw);
    delete stored.invoices[0].input.language;
    raw = JSON.stringify(stored);
  }
  return { billing, model, identity, state, update, issue, makeInvoiceLegacy };
}

test('billing data is private and issuer settings are independent and versioned', async () => {
  const { billing, update, model } = fixture();
  await assert.rejects(billing.getIssuerSettings(nonAdmin, 'nomasoft-inc'), {
    status: 403,
  });
  await assert.rejects(billing.saveIssuerSettings(nonAdmin, update), { status: 403 });
  const original = await billing.saveIssuerSettings(admin, update);
  const kevin = await billing.getIssuerSettings(admin, 'kevin');
  assert.deepEqual(kevin.profile, model.defaultIssuer('kevin'));
  assert.deepEqual(await billing.saveIssuerSettings(admin, update), original);
  await assert.rejects(
    billing.saveIssuerSettings(admin, {
      ...update,
      profile: { ...update.profile, legalName: 'A different name' },
    }),
    { status: 409 },
  );
});

test('issuing snapshots the issuer and blocks stale totals and duplicate work', async () => {
  const { billing, update, issue, state } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const input = { ...issue, issuerRevision: revision };
  await assert.rejects(billing.issueInvoice(nonAdmin, input), { status: 403 });
  state.entries[0].minutes = 1200;
  await assert.rejects(billing.issueInvoice(admin, input), { status: 409 });
  state.entries[0].minutes = 1440;
  const invoice = await billing.issueInvoice(admin, input);
  assert.equal(invoice.number, 'NS-0001');
  assert.equal(invoice.gstCents, 8400);
  assert.equal(invoice.qstCents, 16758);
  assert.equal(invoice.totalCents, 193158);
  assert.deepEqual(await billing.issueInvoice(admin, input), invoice);

  await billing.saveIssuerSettings(admin, {
    ...update,
    revision,
    profile: { ...update.profile, address: 'A new address' },
  });
  const current = await billing.getIssuerSettings(admin, input.issuer);
  await assert.rejects(
    billing.issueInvoice(admin, {
      ...input,
      issuerRevision: current.revision,
      requestId: '11111111-1111-4111-8111-111111111113',
    }),
    { status: 409 },
  );
  assert.equal(
    (await billing.getInvoice(admin, invoice.id)).profile.address,
    update.profile.address,
  );
  assert.deepEqual(await billing.getInvoiceSources(admin, project), []);
});

test('invoice print uses its saved language and older invoices remain French', async () => {
  for (const language of ['en', 'fr']) {
    const { billing, model, update, issue, makeInvoiceLegacy } = fixture();
    const { revision } = await billing.saveIssuerSettings(admin, {
      ...update,
      profile: { ...update.profile, paymentInstructionsEn: 'Pay by e-transfer' },
    });
    const input = {
      ...issue,
      issuerRevision: revision,
      ...(language === 'en' ? { language } : {}),
    };
    const invoice = await billing.issueInvoice(admin, input);
    assert.equal(invoice.input.language, language);
    if (language === 'fr') makeInvoiceLegacy();
    const replay = await billing.issueInvoice(admin, input);
    assert.equal(replay.id, invoice.id);
    await assert.rejects(
      billing.issueInvoice(admin, {
        ...input,
        language: language === 'en' ? 'fr' : 'en',
      }),
      { status: 409 },
    );
    const { default: Page } = load('app/crm/billing/invoices/[id]/page.tsx', {
      '@/lib/crm/billing-session': { billingSession: async () => admin },
      '@/lib/crm/billing-store': billing,
      '@/lib/crm/billing-model': model,
      './copy': load('app/crm/billing/invoices/[id]/copy.ts'),
      './print': { default: ({ label }) => createElement('button', null, label) },
    });
    const markup = renderToStaticMarkup(await Page({ params: { id: invoice.id } }));
    if (language === 'en') {
      assert.match(markup, /lang="en-CA"/);
      assert.match(markup, /<h1>Invoice<\/h1>/);
      assert.match(markup, /Professional services/);
      assert.match(markup, /Pay by e-transfer/);
    } else {
      assert.match(markup, /lang="fr-CA"/);
      assert.match(markup, /<h1>Facture<\/h1>/);
      assert.match(markup, /Services professionnels/);
      assert.match(markup, /Paiement par virement/);
    }
  }
});

test('MCP billing discovery and calls use the authenticated actor', async () => {
  const { billing, model, identity } = fixture();
  const tools = load('lib/mcp/tools.ts', {
    '@/lib/mcp/oauth': { issuer: 'https://nomasoft.dev' },
    '@/lib/crm/billing-model': model,
    '@/lib/crm/billing-store': billing,
    '@/lib/crm/identity': identity,
    '@/lib/crm/model': load('lib/crm/model.ts'),
    '@/lib/crm/task': load('lib/crm/task.ts'),
    '@/lib/crm/note': load('lib/crm/note.ts'),
    '@/lib/crm/handlers/board': {},
    '@/lib/crm/handlers/tasks': {},
    '@/lib/crm/handlers/hours': {},
    '@/lib/crm/handlers/notes': {},
  });
  const { POST } = load('app/api/mcp/route.ts', {
    '@/lib/mcp/tools': tools,
    '@/lib/mcp/oauth': {
      authorized: async (request) => request.headers.get('x-test-actor'),
      supportedOrigin: () => true,
      issuerForRequest: () => 'https://nomasoft.dev',
    },
  });
  async function call(actor, method, params) {
    const response = await POST(
      new Request('https://nomasoft.dev/api/mcp', {
        method: 'POST',
        headers: { 'x-test-actor': actor },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    return response.json();
  }
  const name = 'crm_invoice_issuer';
  assert.ok(
    (await call(admin, 'tools/list')).result.tools.some((tool) => tool.name === name),
  );
  assert.ok(
    !(await call(nonAdmin, 'tools/list')).result.tools.some((tool) => tool.name === name),
  );
  assert.equal(
    (await call(nonAdmin, 'tools/call', { name, arguments: { issuer: 'kevin' } })).error
      .code,
    -32602,
  );
  const response = await call(admin, 'tools/call', {
    name,
    arguments: { issuer: 'kevin' },
  });
  assert.equal(JSON.parse(response.result.content[0].text).profile.prefix, 'KM');
});
