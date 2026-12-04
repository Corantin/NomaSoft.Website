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
    './identity': { ...identity, authSecret: () => 'billing-test-secret' },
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
    delete stored.invoices[0].input.recipientEmail;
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
  const input = {
    ...issue,
    issuerRevision: revision,
    recipientEmail: 'client@example.com',
  };
  await assert.rejects(billing.issueInvoice(nonAdmin, input), { status: 403 });
  await assert.rejects(
    billing.issueInvoice(admin, { ...input, recipientEmail: 'invalid' }),
  );
  state.entries[0].minutes = 1200;
  await assert.rejects(billing.issueInvoice(admin, input), { status: 409 });
  state.entries[0].minutes = 1440;
  const invoice = await billing.issueInvoice(admin, input);
  assert.equal(invoice.number, 'NS-0001');
  assert.equal(invoice.gstCents, 8400);
  assert.equal(invoice.qstCents, 16758);
  assert.equal(invoice.totalCents, 193158);
  assert.equal(
    (await billing.getInvoice(admin, invoice.id)).input.recipientEmail,
    input.recipientEmail,
  );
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
      ...(language === 'en'
        ? {
            language,
            customerAddress: undefined,
            servicePeriod: undefined,
            recipientEmail: 'sendto@example.com',
          }
        : {}),
    };
    const invoice = await billing.issueInvoice(admin, input);
    assert.equal(invoice.input.language, language);
    assert.equal(
      invoice.input.servicePeriod,
      language === 'en' ? '' : issue.servicePeriod,
    );
    assert.equal(
      invoice.input.customerAddress,
      language === 'en' ? '' : issue.customerAddress,
    );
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
    const { default: Document } = invoiceDocument(model);
    const markup = renderToStaticMarkup(createElement(Document, { invoice: replay }));
    assert.doesNotMatch(markup, /sendto@example\.com/);
    if (language === 'en') {
      assert.match(markup, /lang="en-CA"/);
      assert.match(markup, /<h1>Invoice<\/h1>/);
      assert.match(markup, /Professional services/);
      assert.doesNotMatch(markup, /<p><\/p>/);
      assert.match(markup, /Pay by e-transfer/);
    } else {
      assert.match(markup, /lang="fr-CA"/);
      assert.match(markup, /<h1>Facture<\/h1>/);
      assert.match(markup, /Services professionnels/);
      assert.match(markup, /Décembre/);
      assert.match(markup, /Paiement par virement/);
    }
  }
});

test('fixed-price invoices omit the rate column in both languages', async () => {
  const { billing, model, update, issue } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const invoice = await billing.issueInvoice(admin, {
    ...issue,
    issuerRevision: revision,
  });
  const { default: Document } = invoiceDocument(model);
  for (const language of ['fr', 'en']) {
    const localized = { ...invoice, input: { ...invoice.input, language } };
    const hourly = renderToStaticMarkup(createElement(Document, { invoice: localized }));
    assert.match(hourly, /<th scope="col">(Tarif|Rate)<\/th>/);
    const fixed = {
      ...localized,
      lines: [{ description: 'Project milestone', amountCents: invoice.totalCents }],
    };
    const markup = renderToStaticMarkup(createElement(Document, { invoice: fixed }));
    assert.doesNotMatch(markup, /<th scope="col">(Tarif|Rate)<\/th>/);
    assert.equal((markup.match(/<th scope="col">/g) ?? []).length, 3);
    assert.equal((markup.match(/<td>/g) ?? []).length, 3);
  }
});

function invoiceDocument(model) {
  return load('app/crm/billing/invoices/[id]/document.tsx', {
    '@/lib/crm/billing-model': model,
    './copy': load('app/crm/billing/invoices/[id]/copy.ts'),
    './print': { default: ({ label }) => createElement('button', null, label) },
  });
}

test('customer invoice links require a valid signature, show the selected balance, and can be revoked', async () => {
  const { billing, model, update, issue } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const invoice = await billing.issueInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    language: 'en',
  });
  const payment = {
    invoiceId: invoice.id,
    revision: '',
    enabled: true,
    balanceCents: 150000,
    interacUrl: 'https://etransfer.interac.ca/payment-request/test',
  };
  assert.equal((await billing.getInvoiceDelivery(admin, invoice.id)).customerUrl, null);
  await assert.rejects(billing.saveInvoiceDelivery(nonAdmin, payment), { status: 403 });
  await assert.rejects(
    billing.saveInvoiceDelivery(admin, { ...payment, balanceCents: 500000 }),
    { status: 400 },
  );
  assert.equal(
    model.interacPaymentUrl.safeParse('https://etransfer.interac.ca.example.com/request')
      .success,
    false,
  );
  assert.equal(
    model.interacPaymentUrl.safeParse(
      'https://etransfer.interac.ca@other.example/request',
    ).success,
    false,
  );
  assert.equal(model.interacPaymentUrl.safeParse('not a url').success, false);
  const saved = await billing.saveInvoiceDelivery(admin, payment);
  const token = new URL(saved.customerUrl).pathname.split('/').at(-1);
  assert.equal(
    await billing.readPublicInvoice(
      token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'),
    ),
    null,
  );
  const { default: CustomerPage } = load('app/pay/[token]/page.tsx', {
    '@/lib/crm/billing-model': model,
    '@/lib/crm/billing-store': billing,
    '@/app/crm/brand': { CrmBrand: () => null },
    '@/app/crm/billing/invoices/[id]/document': invoiceDocument(model),
    '@/app/crm/billing/invoices/[id]/copy': load('app/crm/billing/invoices/[id]/copy.ts'),
    '@/app/crm/workspace.css': {},
    '@/app/crm/billing/billing.css': {},
  });
  const markup = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.match(markup, /Balance due/);
  assert.match(markup, /1,500.00/);
  assert.match(markup, /Pay with Interac/);
  assert.match(markup, /etransfer.interac.ca\/payment-request\/test/);
  assert.doesNotMatch(markup, /Send to email/);
  await assert.rejects(
    billing.saveInvoiceDelivery(admin, {
      ...payment,
      revision: saved.revision,
      balanceCents: 50000,
    }),
    { status: 400 },
  );
  const cleared = await billing.saveInvoiceDelivery(admin, {
    ...payment,
    revision: saved.revision,
    balanceCents: 50000,
    interacUrl: '',
  });
  assert.equal(cleared.customerUrl, saved.customerUrl);
  const manual = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.match(manual, /id="interac-instructions"/);
  assert.match(
    manual,
    /class="crm-customer-instructions"><h2>Payment instructions<\/h2><p>Paiement par virement/,
  );
  assert.doesNotMatch(manual, /View payment instructions/);
  assert.doesNotMatch(manual, /Pay with Interac/);
  await billing.saveInvoiceDelivery(admin, {
    ...payment,
    revision: cleared.revision,
    balanceCents: 0,
    enabled: false,
    interacUrl: '',
  });
  assert.equal(await billing.readPublicInvoice(token), null);
});

test('invoice email uses the saved balance, escapes issuer text, and sends through a stubbed provider', async (t) => {
  const { billing, model, update, issue } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, {
    ...update,
    profile: { ...update.profile, legalName: 'Business <tag>' },
  });
  const invoice = await billing.issueInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    language: 'en',
  });
  const saved = await billing.saveInvoiceDelivery(admin, {
    invoiceId: invoice.id,
    revision: '',
    enabled: true,
    balanceCents: 150000,
    interacUrl: '',
  });
  const request = {
    invoiceId: invoice.id,
    revision: saved.revision,
    recipient: 'client@example.com',
    requestId,
  };
  const priorKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'test-only';
  t.after(() => {
    if (priorKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = priorKey;
  });
  const called = [];
  const priorFetch = global.fetch;
  global.fetch = async (url, options) => {
    called.push([url, options]);
    return Response.json({ id: 'test-receipt' });
  };
  t.after(() => {
    global.fetch = priorFetch;
  });
  const { sendInvoiceEmail } = load('lib/crm/invoice-email.ts', {
    'server-only': {},
    './billing-model': model,
    './billing-store': billing,
  });
  await assert.rejects(sendInvoiceEmail(nonAdmin, request), { status: 403 });
  await assert.rejects(sendInvoiceEmail(admin, { ...request, revision }), {
    status: 409,
  });
  assert.equal(called.length, 0);
  const sent = await sendInvoiceEmail(admin, request);
  assert.equal(sent.id, 'test-receipt');
  assert.equal(sent.recipient, request.recipient);
  assert.match(sent.acceptedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(called.length, 1);
  const savedReceipt = (await billing.getInvoiceDelivery(admin, invoice.id))
    .emailReceipts[0];
  assert.equal(savedReceipt.recipient, request.recipient);
  assert.equal(savedReceipt.id, 'test-receipt');
  assert.equal(savedReceipt.acceptedAt, sent.acceptedAt);
  assert.deepEqual(await sendInvoiceEmail(admin, request), sent);
  assert.equal(called.length, 1);

  const [url, options] = called[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(
    options.headers['Idempotency-Key'],
    'invoice/' + invoice.id + '/' + requestId,
  );
  const email = JSON.parse(options.body);
  assert.match(email.html, /Business &lt;tag&gt;/);
  assert.match(email.html, /View and pay invoice/);
  assert.ok(email.html.includes(saved.customerUrl));
  assert.match(email.text, /1,500.00/);
  assert.deepEqual(email.to, [request.recipient]);
});

test('issued invoices can be edited without changing totals and voiding revokes the customer link', async () => {
  const { billing, model, update, issue } = fixture();
  const { revision: issuerRevision } = await billing.saveIssuerSettings(admin, update);
  const original = await billing.issueInvoice(admin, { ...issue, issuerRevision });
  const delivery = await billing.saveInvoiceDelivery(admin, {
    invoiceId: original.id,
    revision: '',
    enabled: true,
    balanceCents: 150000,
    interacUrl: '',
  });
  const token = new URL(delivery.customerUrl).pathname.split('/').at(-1);
  const input = {
    invoiceId: original.id,
    revision: '',
    details: {
      ...model.invoiceDetails(original),
      paymentInstructions: 'Instructions corrigées',
    },
  };
  await assert.rejects(billing.editInvoice(nonAdmin, input), { status: 403 });
  const edited = await billing.editInvoice(admin, input);
  assert.equal(edited.number, original.number);
  assert.equal(edited.totalCents, original.totalCents);
  assert.equal(edited.profile.paymentInstructions, original.profile.paymentInstructions);
  assert.equal(
    model.invoiceDetails(await billing.readPublicInvoice(token)).paymentInstructions,
    'Instructions corrigées',
  );
  await assert.rejects(
    billing.editInvoice(admin, {
      ...input,
      details: { ...input.details, paymentInstructions: 'Other instructions' },
    }),
    { status: 409 },
  );
  const { default: Document } = invoiceDocument(model);
  assert.match(
    renderToStaticMarkup(createElement(Document, { invoice: edited })),
    /Instructions corrigées/,
  );
  await assert.rejects(
    billing.voidInvoice(nonAdmin, {
      invoiceId: edited.id,
      revision: edited.documentRevision,
    }),
    { status: 403 },
  );
  await billing.voidInvoice(admin, {
    invoiceId: edited.id,
    revision: edited.documentRevision,
  });
  assert.equal(await billing.readPublicInvoice(token), null);
  assert.ok((await billing.getInvoice(admin, edited.id)).voidedAt);
  assert.equal((await billing.getInvoiceSources(admin, project)).length, 1);
  const replacement = await billing.issueInvoice(admin, {
    ...issue,
    issuerRevision,
    requestId: '11111111-1111-4111-8111-111111111113',
  });
  assert.equal(replacement.number, 'NS-0002');
});

test('MCP billing discovery and calls use the authenticated actor', async () => {
  const { billing, model, identity, update, issue } = fixture();
  const tools = load('lib/mcp/tools.ts', {
    '@/lib/mcp/oauth': { issuer: 'https://nomasoft.dev' },
    '@/lib/crm/billing-model': model,
    '@/lib/crm/billing-store': billing,
    '@/lib/crm/invoice-email': {},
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
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const recipientEmail = 'client@example.com';
  const issued = await call(admin, 'tools/call', {
    name: 'crm_issue_invoice',
    arguments: { ...issue, issuerRevision: revision, recipientEmail },
  });
  assert.equal(
    JSON.parse(issued.result.content[0].text).input.recipientEmail,
    recipientEmail,
  );
});
