const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const ts = require('typescript');
const { createElement } = require('react');
const { createHash, randomUUID } = require('node:crypto');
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
  const drafts = new Map();
  const draftIndexes = new Map();
  const draftLink = load('lib/crm/invoice-draft-link.ts');
  const state = {
    entries: [{ id: 'work-1', engagementId: project, minutes: 1440 }],
    engagements: [
      { id: project, customerId: 'baba-legal', model: 'Hourly', hourlyRateCents: 7000 },
    ],
  };
  state.standalone = [];
  let deletedPayments;
  let boardVersion = 'test';
  const boardSnapshot = () =>
    JSON.stringify({
      customers: [],
      charges: [],
      payments: state.standalone,
      deletedPayments,
      engagements: state.engagements,
      version: boardVersion,
    });

  const redis = {
    redisCommand: async ([command, key, ...args]) => {
      if (command === 'GET') {
        if (key.startsWith('nomasoft:crm:board:')) return boardSnapshot();
        return key.includes(':draft:') ? (drafts.get(key) ?? null) : raw;
      }
      if (command === 'ZREVRANGE') {
        return [...(draftIndexes.get(key) ?? [])]
          .sort((a, b) => b[1] - a[1])
          .map(([id]) => id);
      }
      if (command === 'MGET')
        return [key, ...args].map((draftKey) => drafts.get(draftKey) ?? null);
      const [keyCount, recordKey, previous, next] = args;
      if (command === 'EVAL' && keyCount === 2) {
        const [, draftKey, indexKey, current, value, now, id] = args;
        assert.match(draftKey, /:draft:[a-f0-9]{64}$/);
        assert.match(indexKey, /:drafts:\{[a-f0-9]{64}\}$/);
        assert.equal(draftKey, indexKey + ':draft:' + id);
        if (current !== (drafts.get(draftKey) ?? '')) return 0;
        drafts.set(draftKey, value);
        if (!draftIndexes.has(indexKey)) draftIndexes.set(indexKey, new Map());
        draftIndexes.get(indexKey).set(id, now);
        return 1;
      }
      if (recordKey.startsWith('nomasoft:crm:board:')) {
        if (previous !== boardSnapshot()) return 0;
        const board = JSON.parse(next);
        state.standalone = board.payments;
        deletedPayments = board.deletedPayments;
        boardVersion = board.version;
        return 1;
      }
      if (previous !== raw) return 0;
      raw = next;
      return 1;
    },
  };
  const billingRecords = load('lib/crm/billing-records.ts', {
    'server-only': {},
    './redis': redis,
  });
  const crmModel = load('lib/crm/model.ts');
  const hours = { readTrackedHours: async () => state.entries };
  const board = load('lib/crm/board-store.ts', {
    'server-only': {},
    './model': crmModel,
    './hours': hours,
    './redis': redis,
    './billing-records': billingRecords,
  });
  const billing = load('lib/crm/billing-store.ts', {
    'server-only': {},
    './billing-model': model,
    './invoice-draft-link': draftLink,
    './identity': { ...identity, authSecret: () => 'billing-test-secret' },
    './model': crmModel,
    './board-store': board,
    './billing-records': billingRecords,
    './hours': hours,
    './redis': redis,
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
  return {
    billing,
    board,
    crmModel,
    model,
    identity,
    state,
    update,
    issue,
    makeInvoiceLegacy,
    drafts,
    draftLink,
  };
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
      assert.match(markup, /Software development/);
      assert.doesNotMatch(markup, /<p><\/p>/);
      assert.match(markup, /Pay by e-transfer/);
    } else {
      assert.match(markup, /lang="fr-CA"/);
      assert.match(markup, /<h1>Facture<\/h1>/);
      assert.match(markup, /Développement logiciel/);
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
    '@/lib/crm/invoice-copy': load('lib/crm/invoice-copy.ts'),
    './print': { default: ({ label }) => createElement('button', null, label) },
  });
}

function customerInvoicePage({ model, billing, identity }, getServerSession = async () => null) {
  const brand = { CrmBrand: () => createElement('a', { href: '/' }, 'NomaSoft') };
  const navigation = load('app/crm/navigation.tsx', {
    'next-auth/react': {},
    'next/link': { default: (props) => createElement('a', props) },
    'next/navigation': { usePathname: () => '/pay/test' },
    './brand': brand,
  });
  return load('app/pay/[token]/page.tsx', {
    'next-auth': { getServerSession },
    '@/lib/crm/next-auth': {},
    '@/lib/crm/identity': identity,
    '@/lib/crm/billing-model': model,
    '@/lib/crm/billing-store': billing,
    '@/app/crm/brand': brand,
    '@/app/crm/navigation': navigation,
    '@/app/crm/billing/invoices/[id]/document': invoiceDocument(model),
    '@/lib/crm/invoice-copy': load('lib/crm/invoice-copy.ts'),
    '@/app/crm/workspace.css': {},
    '@/app/crm/billing/billing.css': {},
  }).default;
}

test('customer invoice links require a valid signature, show the selected balance, and can be revoked', async () => {
  const { billing, model, update, issue, identity } = fixture();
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
  let session = null;
  const CustomerPage = customerInvoicePage({ model, billing, identity }, async () => session);
  const markup = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.doesNotMatch(markup, /CRM navigation|Sign out/);
  assert.match(markup, /Balance due/);
  assert.match(markup, /1,500.00/);
  assert.match(markup, /Pay with Interac/);
  assert.match(markup, /etransfer.interac.ca\/payment-request\/test/);
  assert.doesNotMatch(markup, /Send to email/);
  session = { user: { email: admin } };
  const adminMarkup = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.match(adminMarkup, /aria-label="CRM navigation"/);
  assert.match(adminMarkup, /href="\/crm\/billing" aria-current="location">Invoices/);
  assert.match(adminMarkup, />Issuer settings</);
  session = { user: { email: nonAdmin } };
  const memberMarkup = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.match(memberMarkup, />Projects</);
  assert.doesNotMatch(memberMarkup, />Invoices<|>Issuer settings</);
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
    /class="crm-customer-instructions"><h2>Make a payment<\/h2><p>Paiement par virement/,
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

test('project payments reconcile an invoice and keep the original customer link', async () => {
  const { billing, board, crmModel, model, update, issue, state, identity } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const invoice = await billing.issueInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    language: 'en',
  });
  const delivery = await billing.saveInvoiceDelivery(admin, {
    invoiceId: invoice.id,
    revision: '',
    enabled: true,
    balanceCents: invoice.totalCents,
    interacUrl: 'https://etransfer.interac.ca/payment-request/sample',
  });
  state.entries.push({ id: 'new-work', engagementId: project, minutes: 60 });
  const first = {
    id: randomUUID(),
    engagementId: project,
    invoiceId: invoice.id,
    invoiceRevision: delivery.revision,
    date: invoice.issuedOn,
    cents: 10000,
    reference: 'Part 1',
  };
  await assert.rejects(billing.recordInvoicePayment(nonAdmin, first), { status: 403 });
  await assert.rejects(
    billing.recordInvoicePayment(admin, { ...first, cents: invoice.totalCents + 1 }),
    { status: 409 },
  );
  await billing.recordInvoicePayment(admin, first);
  await billing.recordInvoicePayment(admin, first);
  const partial = await billing.getInvoiceDelivery(admin, invoice.id);
  assert.equal(partial.balanceCents, invoice.totalCents - first.cents);
  assert.equal(partial.paymentStatus, 'partial');
  assert.equal(partial.interacUrl, '');
  assert.equal(partial.customerUrl, delivery.customerUrl);
  assert.equal((await board.crmRecords()).payments.length, 1);
  assert.equal((await board.crmRecords()).payments[0].coveredHours, undefined);
  await assert.rejects(
    billing.recordInvoicePayment(admin, { ...first, id: randomUUID() }),
    { status: 409 },
  );

  const final = {
    ...first,
    id: randomUUID(),
    invoiceRevision: partial.revision,
    cents: partial.balanceCents,
  };
  const results = await Promise.allSettled([
    billing.recordInvoicePayment(admin, final),
    billing.recordInvoicePayment(admin, { ...final, id: randomUUID() }),
  ]);
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  const paid = await billing.getInvoiceDelivery(admin, invoice.id);
  assert.equal(paid.balanceCents, 0);
  assert.equal(paid.paymentStatus, 'settled');
  assert.equal(paid.customerUrl, delivery.customerUrl);
  const records = await board.crmRecords();
  assert.equal(records.payments.length, 2);
  assert.deepEqual(records.payments[1].coveredHours, [{ id: 'work-1', minutes: 1440 }]);
  assert.equal(
    crmModel.projectHours(records.engagements[0], state.entries, records.payments)
      .unpaidMinutes,
    60,
  );
  assert.equal(records.payments[1].actor, undefined);
  assert.equal(records.payments[1].invoiceRevision, undefined);
  const CustomerPage = customerInvoicePage({ model, billing, identity });
  const token = new URL(paid.customerUrl).pathname.split('/').at(-1);
  const markup = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.match(markup, /Paid/);
  assert.match(markup, /\$0\.00 CAD/);
  assert.doesNotMatch(markup, /Pay with Interac|Make a payment/);
  const reversal = { action: 'deletePayment', paymentId: first.id, invoiceId: invoice.id, engagementId: project };
  await assert.rejects(billing.deleteInvoicePayment(nonAdmin, reversal), { status: 403 });
  await assert.rejects(
    billing.deleteInvoicePayment(admin, { ...reversal, engagementId: randomUUID() }),
    { status: 409 },
  );
  await Promise.all([
    billing.deleteInvoicePayment(admin, reversal),
    billing.deleteInvoicePayment(admin, reversal),
  ]);
  const reopened = await billing.getInvoiceDelivery(admin, invoice.id);
  assert.equal(reopened.balanceCents, first.cents);
  assert.equal(reopened.paymentStatus, 'partial');
  assert.equal(reopened.customerUrl, delivery.customerUrl);
  assert.notEqual(reopened.revision, paid.revision);
  assert.equal(reopened.interacUrl, '');
  const reopenedMarkup = renderToStaticMarkup(await CustomerPage({ params: { token } }));
  assert.match(reopenedMarkup, /\$100\.00 CAD/);
  assert.doesNotMatch(reopenedMarkup, />Paid</);
  const remaining = await board.crmRecords();
  assert.deepEqual(remaining.payments.map(({ id }) => id), [final.id]);
  const projectWithRate = remaining.engagements[0];
  const reopenedHours = crmModel.projectHours(projectWithRate, state.entries, remaining.payments);
  assert.equal(reopenedHours.unpaidMinutes, 1500);
  assert.equal(reopenedHours.unpaidCents, 175000);
  const unrated = { ...projectWithRate, hourlyRateCents: null };
  assert.equal(crmModel.projectHours(unrated, state.entries, remaining.payments).unpaidCents, null);
  assert.equal(crmModel.projectHours(unrated, [], []).unpaidCents, 0);
  await assert.rejects(billing.recordInvoicePayment(admin, first), { status: 409 });
  await billing.recordInvoicePayment(admin, {
    ...first,
    id: randomUUID(),
    invoiceRevision: reopened.revision,
  });
  const standalone = await board.crmRecords({
    action: 'payment',
    payment: {
      id: randomUUID(),
      engagementId: project,
      date: invoice.issuedOn,
      cents: 7000,
      reference: '',
    },
  });
  assert.equal(standalone.payments.length, 3);
  assert.equal(state.standalone.length, 1);
  assert.equal(
    crmModel.projectHours(standalone.engagements[0], state.entries, standalone.payments)
      .unpaidMinutes,
    0,
  );
  const standalonePayment = state.standalone[0];
  const standaloneRemoval = { action: 'deletePayment', paymentId: standalonePayment.id, engagementId: project };
  const afterRemoval = await board.crmRecords(standaloneRemoval);
  assert.equal(afterRemoval.payments.length, 2);
  assert.equal(afterRemoval.deletedPayments, undefined);
  assert.equal(crmModel.projectHours(afterRemoval.engagements[0], state.entries, afterRemoval.payments).unpaidMinutes, 60);
  assert.deepEqual(await board.crmRecords(standaloneRemoval), afterRemoval);
  assert.deepEqual(await board.crmRecords({ action: 'payment', payment: standalonePayment }), afterRemoval);
});

function loadInvoiceEmail(model, billing) {
  const pdf = load('lib/crm/invoice-pdf.ts', {
    'server-only': {},
    pdfmake: { default: require('pdfmake') },
    'pdfmake/build/vfs_fonts': { default: require('pdfmake/build/vfs_fonts') },
    './billing-model': model,
    './invoice-copy': load('lib/crm/invoice-copy.ts'),
  });
  const email = load('lib/crm/invoice-email.ts', {
    'server-only': {},
    './billing-model': model,
    './billing-store': billing,
    './invoice-pdf': pdf,
  });
  return { ...email, ...pdf };
}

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
  const { sendInvoiceEmail, invoiceEmail, invoicePdf } = loadInvoiceEmail(model, billing);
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
  assert.match(email.html, /View invoice/);
  assert.doesNotMatch(email.html, /View and pay invoice/);
  assert.ok(email.html.includes(saved.customerUrl));
  assert.match(email.text, /1,500.00/);
  assert.deepEqual(email.to, [request.recipient]);
  assert.equal(email.attachments.length, 1);
  const [attachment] = email.attachments;
  assert.equal(attachment.filename, 'Invoice-' + invoice.number + '.pdf');
  const bytes = Buffer.from(attachment.content, 'base64');
  assert.match(bytes.subarray(0, 8).toString(), /^%PDF-/);
  const withDelivery = await billing.getInvoice(admin, invoice.id);
  assert.deepEqual(await invoicePdf(withDelivery), bytes);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(await invoicePdf(withDelivery), bytes);

  const french = { ...withDelivery, input: { ...withDelivery.input, language: 'fr' } };
  const withoutCheckout = invoiceEmail(french, saved.customerUrl, 150000);
  assert.match(withoutCheckout.html, /Consulter la facture/);
  assert.doesNotMatch(withoutCheckout.html, /Consulter et payer la facture/);
  const checkout = {
    ...french,
    delivery: {
      ...french.delivery,
      interacUrl: 'https://etransfer.interac.ca/payment-request/test',
    },
  };
  assert.match(
    invoiceEmail(checkout, saved.customerUrl, 150000).html,
    /Consulter et payer la facture/,
  );
  assert.doesNotMatch(
    invoiceEmail(checkout, saved.customerUrl, 0).html,
    /Consulter et payer la facture/,
  );
});

test('publishing a draft confirms the configured address and retries email without issuing twice', async (t) => {
  const { billing, model, update, issue } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const recipientEmail = 'client@example.com';
  const draft = await billing.previewInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    recipientEmail,
  });
  const { publishInvoice } = loadInvoiceEmail(model, billing);
  const input = {
    draftId: draft.draftId,
    previewRevision: draft.previewRevision,
    requestId,
    confirmed: true,
    confirmedRecipient: recipientEmail,
  };
  const attempts = [];
  const priorKey = process.env.RESEND_API_KEY;
  const priorFetch = global.fetch;
  process.env.RESEND_API_KEY = 'test-only';
  global.fetch = async (url, options) => {
    attempts.push([url, options.headers['Idempotency-Key'], options.body]);
    return attempts.length === 1
      ? Response.json({}, { status: 503 })
      : Response.json({ id: 'publish-receipt' });
  };
  t.after(() => {
    if (priorKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = priorKey;
    global.fetch = priorFetch;
  });

  await assert.rejects(publishInvoice(nonAdmin, input), { status: 403 });
  await assert.rejects(publishInvoice(admin, { ...input, confirmed: false }));
  await assert.rejects(
    publishInvoice(admin, { ...input, confirmedRecipient: 'other@example.com' }),
    {
      status: 400,
    },
  );
  assert.equal((await billing.listInvoices(admin, {})).length, 0);
  assert.equal(attempts.length, 0);

  const first = await publishInvoice(admin, input);
  assert.equal(first.invoice.number, 'NS-0001');
  assert.equal(first.email.status, 'not_confirmed');
  assert.match(billing.publicInvoiceUrl(first.invoice), /nomasoft\.dev\/pay\//);
  assert.equal(first.invoice.delivery.balanceCents, first.invoice.totalCents);
  assert.equal(first.invoice.delivery.interacUrl, '');
  assert.equal(await billing.getOpenInvoiceDraft(admin, draft.draftId), null);

  const retry = await publishInvoice(admin, input);
  assert.equal(retry.invoice.id, first.invoice.id);
  assert.equal(retry.email.status, 'accepted');
  assert.equal(retry.email.id, 'publish-receipt');
  assert.equal((await billing.listInvoices(admin, {})).length, 1);
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(JSON.parse(attempts[1][2]).attachments[0].filename, 'Facture-NS-0001.pdf');
  assert.equal((await publishInvoice(admin, input)).email.status, 'accepted');
  assert.equal(attempts.length, 2);
  await assert.rejects(
    publishInvoice(admin, { ...input, confirmedRecipient: undefined }),
    {
      status: 409,
    },
  );
  const linkOnly = await billing.previewInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    recipientEmail,
    sources: [],
    advance: { description: 'Acompte', amountCents: 1000 },
  });
  const published = await publishInvoice(admin, {
    draftId: linkOnly.draftId,
    previewRevision: linkOnly.previewRevision,
    requestId: randomUUID(),
    confirmed: true,
  });
  assert.equal(published.email.status, 'not_requested');
  assert.ok(billing.publicInvoiceUrl(published.invoice));
  assert.equal(attempts.length, 2);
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
  const { billing, board, crmModel, model, identity, update, issue, state } = fixture();
  const boardHandler = load('lib/crm/handlers/board.ts', {
    '@/lib/crm/board-store': board,
    '@/lib/crm/model': crmModel,
    '@/lib/crm/billing-store': billing,
    '@/lib/crm/hours': { HoursUnavailable: class extends Error {} },
    '@/lib/crm/redis': {
      projectTaskKey: (id) => id,
      redisPipeline: async (commands) => commands.map(() => []),
    },
    '@/lib/crm/task': load('lib/crm/task.ts'),
  });
  const tools = load('lib/mcp/tools.ts', {
    '@/lib/mcp/oauth': { issuer: 'https://nomasoft.dev' },
    '@/lib/crm/billing-model': model,
    '@/lib/crm/billing-store': billing,
    '@/lib/crm/invoice-email': {},
    '@/lib/crm/identity': identity,
    '@/lib/crm/model': load('lib/crm/model.ts'),
    '@/lib/crm/task': load('lib/crm/task.ts'),
    '@/lib/crm/note': load('lib/crm/note.ts'),
    '@/lib/crm/handlers/board': boardHandler,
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
  const billingTools = [
    name,
    'crm_list_issuers',
    'crm_get_issuer_settings',
    'crm_save_issuer_settings',
    'crm_list_invoices',
    'crm_get_invoice',
    'crm_preview_invoice',
    'crm_save_invoice_draft',
    'crm_get_invoice_draft',
    'crm_issue_invoice',
    'crm_publish_invoice',
    'crm_edit_invoice',
    'crm_void_invoice',
    'crm_get_invoice_document',
    'crm_list_billable_items',
    'crm_list_advances',
    'crm_apply_advance',
    'crm_refund_advance',
    'crm_get_invoice_delivery',
    'crm_save_invoice_delivery',
    'crm_send_invoice_email',
  ];
  const adminTools = (await call(admin, 'tools/list')).result.tools.map(
    (tool) => tool.name,
  );
  const memberTools = (await call(nonAdmin, 'tools/list')).result.tools.map(
    (tool) => tool.name,
  );
  for (const tool of billingTools) {
    assert.ok(adminTools.includes(tool), tool);
    assert.ok(!memberTools.includes(tool), tool);
  }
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
  state.entries.push({ id: 'work-2', engagementId: project, minutes: 60 });
  const recipientEmail = 'client@example.com';
  const payload = {
    ...issue,
    issuerRevision: revision,
    recipientEmail,
    sources: ['work-1', 'work-2'],
    customLines: [{ description: 'Hosting', amountCents: 5000 }],
    overrides: [{ sourceId: 'work-1', minutes: 1800 }],
    advance: { description: 'Avance de services', amountCents: 790000 },
  };
  const denied = await call(admin, 'tools/call', {
    name: 'crm_issue_invoice',
    arguments: payload,
  });
  assert.equal(denied.result.isError, true);

  const preview = await call(admin, 'tools/call', {
    name: 'crm_preview_invoice',
    arguments: payload,
  });
  const draft = preview.result.structuredContent;
  assert.equal(draft.subtotalCents, 1012000);
  assert.equal(draft.gstCents, 50600);
  assert.equal(draft.qstCents, 100947);
  assert.equal(draft.lines.length, 3);
  assert.equal(draft.lines[0].description, 'Développement logiciel');
  assert.equal(draft.lines[0].minutes, 1860);
  assert.equal(draft.lines[0].amountCents, 217000);
  assert.deepEqual(
    draft.lines[0].hourSources.map(({ id }) => id),
    ['work-1', 'work-2'],
  );
  assert.deepEqual(draft.lines[1], { description: 'Hosting', amountCents: 5000 });
  assert.equal(draft.lines[2].amountCents, 790000);
  assert.match(
    draft.previewUrl,
    /^https:\/\/nomasoft\.dev\/crm\/invoice-drafts\/[a-f0-9]{64}$/,
  );
  assert.equal(draft.draftUrl, draft.previewUrl + '?edit=1');
  assert.equal(draft.previewExpiresAt, undefined);
  assert.equal(await billing.getInvoice(admin, payload.requestId), null);

  const overview = await call(admin, 'tools/call', {
    name: 'crm_billing_overview',
    arguments: {},
  });
  assert.equal(overview.result.structuredContent.drafts[0].previewUrl, draft.previewUrl);
  assert.equal(overview.result.structuredContent.drafts[0].draftUrl, draft.draftUrl);
  const reopened = await call(admin, 'tools/call', {
    name: 'crm_get_invoice_draft',
    arguments: { draftId: draft.draftId },
  });
  assert.deepEqual(reopened.result.structuredContent, draft);
  const issued = await call(admin, 'tools/call', {
    name: 'crm_issue_invoice',
    arguments: {
      ...draft.input,
      requestId: payload.requestId,
      draftId: draft.draftId,
      previewRevision: draft.previewRevision,
      expectedSubtotalCents: draft.subtotalCents,
      confirmed: true,
    },
  });
  const invoice = issued.result.structuredContent;
  assert.equal(invoice.input.recipientEmail, recipientEmail);
  assert.equal(invoice.delivery.balanceCents, 1163547);
  const document = await call(admin, 'tools/call', {
    name: 'crm_get_invoice_document',
    arguments: { invoiceId: invoice.id },
  });
  assert.equal(document.result.structuredContent.documentUrl, invoice.documentUrl);
  const list = await call(admin, 'tools/call', {
    name: 'crm_list_invoices',
    arguments: { project, status: 'unpaid', limit: 1 },
  });
  assert.equal(list.result.structuredContent.items[0].id, invoice.id);
  assert.equal(list.result.structuredContent.nextOffset, null);
  const recordPayment = {
    name: 'crm_record_payment',
    arguments: {
      payment: {
        id: randomUUID(),
        engagementId: project,
        invoiceId: invoice.id,
        invoiceRevision: invoice.delivery.revision,
        date: invoice.issuedOn,
        cents: invoice.totalCents,
        reference: 'MCP reconciliation',
      },
    },
  };
  const forbidden = await call(nonAdmin, 'tools/call', recordPayment);
  assert.equal(forbidden.result.isError, true);
  state.entries[1].minutes = 90;
  const paymentResponse = await call(admin, 'tools/call', recordPayment);
  assert.equal(paymentResponse.result.isError, false);
  assert.equal(
    paymentResponse.result.structuredContent.payments[0].invoiceId,
    invoice.id,
  );
  assert.equal((await billing.getInvoiceDelivery(admin, invoice.id)).balanceCents, 0);
  assert.deepEqual(
    (await billing.getInvoice(admin, invoice.id)).payments[0].coveredHours,
    [
      { id: 'work-1', minutes: 1440 },
      { id: 'work-2', minutes: 60 },
    ],
  );
  const paymentList = await call(admin, 'tools/call', {
    name: 'crm_list_payments',
    arguments: { project },
  });
  assert.equal(
    paymentList.result.structuredContent.items[0].id,
    recordPayment.arguments.payment.id,
  );
  const deleteCall = {
    name: 'crm_delete_payment',
    arguments: {
      paymentId: recordPayment.arguments.payment.id,
      invoiceId: invoice.id,
      engagementId: project,
      confirmed: true,
    },
  };
  assert.equal((await call(nonAdmin, 'tools/call', deleteCall)).result.isError, true);
  const removed = await call(admin, 'tools/call', deleteCall);
  assert.equal(removed.result.isError, false);
  assert.deepEqual(removed.result.structuredContent.payments, []);
  assert.equal(
    (await billing.getInvoiceDelivery(admin, invoice.id)).balanceCents,
    invoice.totalCents,
  );
  const badEmail = await call(admin, 'tools/call', {
    name: 'crm_send_invoice_email',
    arguments: {
      invoiceId: invoice.id,
      revision,
      requestId: randomUUID(),
      recipient: recipientEmail,
      confirmedRecipient: 'different@example.com',
    },
  });
  assert.equal(badEmail.result.isError, true);
  assert.match(badEmail.result.content[0].text, /confirmed recipient/i);
});

test('invoice draft links open a private printable snapshot without reserving a number', async () => {
  const { billing, model, update, issue, drafts, draftLink, state } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const data = { ...issue, issuerRevision: revision };
  const preview = await billing.previewInvoice(admin, data);
  const replay = await billing.previewInvoice(admin, data);
  assert.equal(preview.previewPath, replay.previewPath);
  assert.equal(drafts.size, 1);
  const overview = await billing.getBillingOverview(admin);
  assert.equal(overview.drafts.length, 1);
  assert.equal(overview.drafts[0].previewPath, preview.previewPath);
  assert.equal(overview.drafts[0].totalCents, preview.totalCents);
  assert.equal(overview.invoices.length, 0);
  await assert.rejects(billing.getBillingOverview(nonAdmin), { status: 403 });
  const [id] = preview.previewPath.split('/').slice(-1);

  let session = admin;
  const { default: DraftPage } = load('app/crm/invoice-drafts/[id]/page.tsx', {
    'next/navigation': {
      notFound: () => {
        throw new Error('not found');
      },
      redirect: (url) => {
        throw new Error('redirect: ' + url);
      },
    },
    '@/lib/crm/auth': { hasSession: async () => session === nonAdmin },
    '@/lib/crm/billing-session': {
      billingSession: async () => (session === admin ? admin : null),
    },
    '@/lib/crm/billing-store': billing,
    '@/lib/crm/invoice-draft-link': draftLink,
    '../../billing/shell': { default: ({ children }) => children },
    '../../billing/invoices/[id]/document': invoiceDocument(model),
  });
  state.entries[0].minutes = 720;
  const markup = renderToStaticMarkup(await DraftPage({ params: { id } }));
  assert.match(markup, /Brouillon/);
  assert.match(markup, /Date d’émission proposée/);
  assert.match(markup, /24 h/);
  assert.doesNotMatch(markup, /NS-0001/);
  assert.deepEqual(await billing.listInvoices(admin), []);
  await assert.rejects(billing.getInvoiceDraft(nonAdmin, id), { status: 403 });

  session = nonAdmin;
  await assert.rejects(DraftPage({ params: { id } }), /not found/);
  session = null;
  await assert.rejects(
    DraftPage({ params: { id } }),
    new RegExp(`redirect: /crm/login\\?invoiceDraft=${id}`),
  );
  assert.equal(draftLink.invoiceDraftLogin('https://example.com'), null);
  assert.equal(draftLink.invoiceDraftLogin(id).destination, preview.previewPath);
  assert.equal(draftLink.invoiceDraftLogin(id, true).destination, preview.draftPath);
  await assert.rejects(
    DraftPage({ params: { id }, searchParams: { edit: '1' } }),
    /invoiceDraftEdit=1/,
  );
  session = admin;
  state.entries[0].minutes = 1440;
  const edited = await billing.previewInvoice(admin, {
    ...data,
    draftId: id,
    draftRevision: preview.previewRevision,
    customerAddress: 'New address from the UI',
  });
  assert.equal(edited.draftId, id);
  assert.equal(edited.previewPath, preview.previewPath);
  assert.notEqual(edited.previewRevision, preview.previewRevision);
  assert.equal((await billing.getBillingOverview(admin)).drafts.length, 1);
  assert.equal(
    (await billing.getOpenInvoiceDraft(admin, id)).input.customerAddress,
    'New address from the UI',
  );
  await assert.rejects(
    billing.previewInvoice(admin, {
      ...data,
      draftId: id,
      draftRevision: preview.previewRevision,
      customerAddress: 'Stale edit',
    }),
    { status: 409 },
  );
  await assert.rejects(
    billing.issueInvoice(admin, {
      ...data,
      draftId: id,
      previewRevision: preview.previewRevision,
    }),
    { status: 409 },
  );
  const invoice = await billing.issueInvoice(admin, {
    ...data,
    ...edited.input,
    draftId: id,
    previewRevision: edited.previewRevision,
  });
  assert.equal(invoice.number, 'NS-0001');
  assert.equal(await billing.getOpenInvoiceDraft(admin, id), null);
  const afterIssue = await billing.getBillingOverview(admin);
  assert.equal(afterIssue.drafts.length, 0);
  assert.equal(afterIssue.invoices.length, 1);
  // A stale index entry is harmless if its snapshot is gone.
  drafts.clear();
  assert.equal((await billing.getBillingOverview(admin)).drafts.length, 0);
  await assert.rejects(DraftPage({ params: { id } }), /not found/);
});

test('a preview detects changes to overridden source data and preserves the logged time', async () => {
  const { billing, issue, update, state } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const input = {
    ...issue,
    issuerRevision: revision,
    overrides: [{ sourceId: 'work-1', minutes: 1200 }],
  };
  const draft = await billing.previewInvoice(admin, input);
  const confirm = {
    ...input,
    previewRevision: draft.previewRevision,
    expectedSubtotalCents: draft.subtotalCents,
  };
  state.entries[0].minutes = 1400;
  await assert.rejects(billing.issueInvoice(admin, confirm), { status: 409 });
  state.entries[0].minutes = 1440;
  const invoice = await billing.issueInvoice(admin, confirm);
  assert.equal(invoice.lines[0].minutes, 1200);
  assert.equal(invoice.lines[0].hourSources[0].id, 'work-1');
  assert.equal(state.entries[0].minutes, 1440);
  assert.deepEqual(await billing.getInvoiceSources(admin, project), []);
});

test('an unchanged draft reviewed before hourly grouping issues with its original lines', async () => {
  const { billing, issue, update, drafts } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const draft = await billing.previewInvoice(admin, {
    ...issue,
    issuerRevision: revision,
  });
  const [key, raw] = drafts.entries().next().value;
  const stored = JSON.parse(raw);
  const { input, previewRevision, ...snapshot } = stored.draft;
  snapshot.lines = [
    {
      description: 'Services professionnels',
      sourceId: 'work-1',
      sourceMinutes: 1440,
      loggedMinutes: 1440,
      minutes: 1440,
      rateCents: 7000,
      amountCents: 168000,
    },
  ];
  const legacyRevision = createHash('sha256')
    .update(JSON.stringify([input, snapshot]))
    .digest('hex');
  stored.draft = { input, ...snapshot, previewRevision: legacyRevision };
  drafts.set(key, JSON.stringify(stored));

  const invoice = await billing.issueInvoice(admin, {
    ...input,
    requestId,
    draftId: draft.draftId,
    previewRevision: legacyRevision,
    expectedSubtotalCents: draft.subtotalCents,
  });
  assert.deepEqual(invoice.lines, snapshot.lines);
});

test('paid advance credits cannot be overdrawn, are released on void, and support recorded refunds', async () => {
  const { billing, model, issue, update, state } = fixture();
  const { revision } = await billing.saveIssuerSettings(admin, update);
  const earlier = await billing.issueInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    requestId: randomUUID(),
  });
  const advanceDraft = await billing.previewInvoice(admin, {
    ...issue,
    issuerRevision: revision,
    sources: [],
    advance: { description: 'Advance', amountCents: 100000 },
  });
  const advance = await billing.issueInvoice(admin, {
    ...advanceDraft.input,
    previewRevision: advanceDraft.previewRevision,
    expectedSubtotalCents: advanceDraft.subtotalCents,
    requestId: randomUUID(),
  });

  async function invoiceForSource(source, engagementId) {
    state.entries.push({ id: source, engagementId, minutes: 1440 });
    return billing.issueInvoice(admin, {
      ...issue,
      project: engagementId,
      issuerRevision: revision,
      sources: [source],
      requestId: randomUUID(),
    });
  }
  const otherProject = randomUUID();
  state.engagements.push({ ...state.engagements[0], id: otherProject });
  const other = await invoiceForSource('other-project', otherProject);
  const first = await invoiceForSource('first-target', project);
  const second = await invoiceForSource('second-target', project);
  const apply = {
    invoiceId: first.id,
    advanceId: advance.id,
    amountCents: 75000,
    requestId: randomUUID(),
    revision: '',
    confirmed: true,
  };
  await assert.rejects(billing.applyAdvance(nonAdmin, apply), { status: 403 });
  await assert.rejects(billing.applyAdvance(admin, apply), { status: 409 });
  const advancePayment = {
    id: randomUUID(),
    engagementId: project,
    invoiceId: advance.id,
    invoiceRevision: '',
    date: advance.issuedOn,
    cents: advance.totalCents,
    reference: '',
  };
  await billing.recordInvoicePayment(admin, advancePayment);
  const paid = await billing.getInvoiceDelivery(admin, advance.id);
  const deleteAdvancePayment = {
    action: 'deletePayment', invoiceId: advance.id, engagementId: project, paymentId: advancePayment.id,
  };
  assert.equal(
    (await billing.listAdvances(admin))[0].availableCents,
    model.invoiceAmounts(100000, 'quebec-standard').totalCents,
  );
  await assert.rejects(billing.applyAdvance(admin, { ...apply, invoiceId: other.id }), {
    status: 409,
  });
  await assert.rejects(billing.applyAdvance(admin, { ...apply, invoiceId: earlier.id }), {
    status: 409,
  });
  const results = await Promise.allSettled([
    billing.applyAdvance(admin, apply),
    billing.applyAdvance(admin, {
      ...apply,
      invoiceId: second.id,
      requestId: randomUUID(),
    }),
  ]);
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  const [winner] = results.filter(({ status }) => status === 'fulfilled');
  const applied = winner.value;
  await assert.rejects(billing.deleteInvoicePayment(admin, deleteAdvancePayment), { status: 409 });
  const delivery = await billing.getInvoiceDelivery(admin, applied.id);
  assert.equal(delivery.creditCents, 75000);
  assert.equal(delivery.balanceCents, applied.totalCents - 75000);
  const replay = await billing.applyAdvance(admin, {
    ...apply,
    invoiceId: applied.id,
    requestId: applied.advanceApplications[0].requestId,
  });
  assert.equal(replay.advanceApplications.length, 1);
  const markup = renderToStaticMarkup(
    createElement(invoiceDocument(model).default, { invoice: applied }),
  );
  assert.match(markup, /Crédit d’avance appliqué/);
  await assert.rejects(
    billing.voidInvoice(admin, { invoiceId: advance.id, revision: '' }),
    { status: 409 },
  );
  await billing.voidInvoice(admin, {
    invoiceId: applied.id,
    revision: applied.documentRevision,
  });
  const restored = (await billing.listAdvances(admin))[0];
  assert.equal(restored.availableCents, advance.totalCents);

  const refund = {
    invoiceId: advance.id,
    revision: paid.revision,
    requestId: randomUUID(),
    amountCents: restored.availableCents,
    confirmed: true,
    reference: 'transfer-ref-1',
  };
  const refunded = await billing.refundAdvance(admin, refund);
  assert.equal(refunded.availableCents, 0);
  assert.deepEqual(await billing.refundAdvance(admin, refund), refunded);
  await assert.rejects(billing.deleteInvoicePayment(admin, deleteAdvancePayment), { status: 409 });
  await assert.rejects(
    billing.refundAdvance(admin, {
      ...refund,
      requestId: randomUUID(),
      revision: refunded.revision,
    }),
    { status: 409 },
  );
  const stored = await billing.getInvoice(admin, advance.id);
  await billing.voidInvoice(admin, {
    invoiceId: advance.id,
    revision: stored.documentRevision,
  });
  assert.ok((await billing.listAdvances(admin))[0].voidedAt);
});
