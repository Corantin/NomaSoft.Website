import 'server-only';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { redisCommand } from './redis';
import {
  billingRecordsKey as key,
  readBilling,
  type BillingRecords,
} from './billing-records';
import {
  invoiceDraftEditPath,
  invoiceDraftPath,
  isInvoiceDraftId,
} from './invoice-draft-link';
import { authSecret, canManageBilling } from './identity';
import { crmRecords } from './board-store';
import { readTrackedHours } from './hours';
import {
  acceptsPayments,
  coveredMinutesByEntry,
  deletePayment,
  payment,
  type Payment,
} from './model';
import {
  applyAdvanceInput,
  defaultIssuer,
  invoiceBalanceCents,
  invoiceCollectibleCents,
  invoiceCreditCents,
  issuerIds,
  previewInvoiceInput,
  saveInvoiceDraftInput,
  refundAdvanceInput,
  editInvoiceInput,
  invoiceDocumentRevision,
  invoiceDetails,
  type InvoiceEmailReceipt,
  issueInvoiceInput,
  interacPaymentUrl,
  invoiceDeliveryInput,
  type InvoiceDelivery,
  invoiceIssueDate,
  invoiceIssuerProblem,
  invoiceTaxOptions,
  type InvoiceLanguage,
  invoiceAmounts,
  saveIssuerInput,
  supportsInvoice,
  developmentLineDescription,
  type Invoice,
  type InvoiceLine,
  type InvoiceDraft,
  type SavedInvoiceDraft,
  type IssuerId,
  type IssuerSettings,
} from './billing-model';

const saveIfCurrent = `
local current = redis.call('GET', KEYS[1]) or ''
if current ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
return 1`;

export class BillingError extends Error {
  constructor(
    message: string,
    public status: number = 400,
  ) {
    super(message);
  }
}

function requireBilling(actor: unknown) {
  if (!canManageBilling(actor))
    throw new BillingError(
      'Billing settings are restricted to the billing administrator.',
      403,
    );
  return actor;
}

function issuerSettings(records: BillingRecords, id: IssuerId): IssuerSettings {
  return (
    records.issuers[id] ?? {
      profile: defaultIssuer(id),
      revision: '',
      updatedAt: null,
    }
  );
}

export async function getIssuerSettings(actor: unknown, id: IssuerId) {
  requireBilling(actor);
  return issuerSettings((await readBilling()).records, id);
}

export async function listIssuers(actor: unknown) {
  requireBilling(actor);
  const { records } = await readBilling();
  return issuerIds.map((issuer) => ({ issuer, ...issuerSettings(records, issuer) }));
}

export async function saveIssuerSettings(actor: unknown, input: unknown) {
  requireBilling(actor);
  const { issuer, profile, revision } = saveIssuerInput.parse(input);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { records, raw } = await readBilling();
    const current = issuerSettings(records, issuer);
    if (current.revision !== revision) {
      if (JSON.stringify(current.profile) === JSON.stringify(profile)) return current;
      throw new BillingError(
        'This profile changed. Reload before saving your edits.',
        409,
      );
    }
    if (
      Object.entries(records.issuers).some(
        ([id, settings]) => id !== issuer && settings.profile.prefix === profile.prefix,
      )
    )
      throw new BillingError('Choose a prefix unique to this issuer.');
    const saved = {
      profile,
      revision: randomUUID(),
      updatedAt: new Date().toISOString(),
    };
    records.issuers[issuer] = saved;
    if (await redisCommand(['EVAL', saveIfCurrent, 1, key, raw, JSON.stringify(records)]))
      return saved;
  }
  throw new BillingError('Billing settings changed. Try saving again.', 409);
}

export async function getBillingOverview(actor: unknown) {
  const owner = requireBilling(actor);
  const [{ records }, board, drafts] = await Promise.all([
    readBilling(),
    crmRecords(),
    readInvoiceDrafts(owner),
  ]);
  const issuedRevisions = new Set(
    records.invoices.map(({ input }) => input.previewRevision),
  );
  const issuedDrafts = new Set(records.invoices.map(({ input }) => input.draftId));
  return {
    projects: board.engagements
      .filter(({ model }) => supportsInvoice(model))
      .map(({ id, title, customerId }) => {
        const customer = board.customers.find(({ id }) => id === customerId);
        return {
          id,
          title,
          customer: customer?.name ?? '',
          customerEmail: customer?.email ?? '',
        };
      }),
    drafts: drafts
      .filter(
        ({ id, draft }) =>
          !issuedDrafts.has(id) && !issuedRevisions.has(draft.previewRevision),
      )
      .map(({ id, draft, updatedAt, expiresAt }) => ({
        id,
        previewPath: invoiceDraftPath(id),
        draftPath: invoiceDraftEditPath(id),
        updatedAt: draftSavedAt(updatedAt, expiresAt),
        customerName: draft.input.customerName,
        issuerName: draft.profile.legalName,
        projectId: draft.input.project,
        currency: draft.profile.currency,
        totalCents: draft.totalCents,
      })),
    invoices: [...records.invoices].reverse().map(invoiceSummary),
  };
}

function invoiceSummary(invoice: Invoice) {
  return {
    id: invoice.id,
    number: invoice.number,
    projectId: invoice.input.project,
    issuer: invoice.input.issuer,
    issuedOn: invoice.issuedOn,
    customerName: invoiceDetails(invoice).customerName,
    totalCents: invoice.totalCents,
    currency: invoice.profile.currency,
    voidedAt: invoice.voidedAt,
    documentRevision: invoice.documentRevision ?? '',
    paymentStatus: invoicePaymentStatus(invoice),
    balanceCents: invoiceBalanceCents(invoice),
    deliveryRevision: invoice.delivery?.revision ?? '',
    creditCents: invoiceCreditCents(invoice),
  };
}

export async function listInvoices(
  actor: unknown,
  filters: {
    project?: string;
    issuer?: IssuerId;
    status?: ReturnType<typeof invoicePaymentStatus>;
  },
) {
  requireBilling(actor);
  const { records } = await readBilling();
  return records.invoices
    .filter(
      (invoice) =>
        (!filters.project || invoice.input.project === filters.project) &&
        (!filters.issuer || invoice.input.issuer === filters.issuer) &&
        (!filters.status || invoicePaymentStatus(invoice) === filters.status),
    )
    .reverse()
    .map(invoiceSummary);
}

type BillableSource = {
  id: string;
  description: string;
  selectionLabel: string;
  amountCents: number;
  minutes?: number;
  loggedMinutes?: number;
  rateCents?: number;
};

async function projectSources(
  projectId: string,
  language: InvoiceLanguage = 'fr',
  includeSources = true,
): Promise<{ customerId: string; sources: BillableSource[] }> {
  const board = await crmRecords();
  const project = board.engagements.find(({ id }) => id === projectId);
  if (!project) throw new BillingError('Project not found.', 404);
  if (!supportsInvoice(project.model))
    throw new BillingError('Choose an hourly or fixed-installment project.');
  const customerId = project.customerId;
  if (!includeSources) return { customerId, sources: [] };
  if (project.model === 'Fixed installments') {
    const sources: BillableSource[] = board.charges
      .filter((charge) => charge.engagementId === projectId && !charge.issued)
      .map(({ id, label, cents }) => ({
        id,
        description: label,
        selectionLabel: label,
        amountCents: cents,
      }));
    return { customerId, sources };
  }
  const rateCents = project.hourlyRateCents;
  if (!rateCents)
    throw new BillingError('Set the project’s confirmed hourly rate before invoicing.');
  const covered = coveredMinutesByEntry(projectId, board.payments);
  const service = language === 'en' ? 'Professional services' : 'Services professionnels';
  const sources: BillableSource[] = (await readTrackedHours()).flatMap((entry) => {
    if (entry.engagementId !== projectId) return [];
    const minutes = entry.minutes - (covered.get(entry.id) ?? 0);
    if (minutes <= 0) return [];
    return [
      {
        id: entry.id,
        description: [service, entry.date].filter(Boolean).join(' · '),
        selectionLabel:
          [entry.date, entry.member, entry.description].filter(Boolean).join(' · ') ||
          'Services professionnels',
        amountCents: Math.round((minutes * rateCents) / 60),
        minutes,
        loggedMinutes: entry.minutes,
        rateCents,
      },
    ];
  });
  return { customerId, sources };
}

function billedSources(records: BillingRecords, project: string) {
  return new Set(
    records.invoices
      .filter((invoice) => !invoice.voidedAt && invoice.input.project === project)
      .flatMap((invoice) => invoice.input.sources),
  );
}

export async function getInvoiceSources(actor: unknown, project: string) {
  requireBilling(actor);
  const [{ records }, { sources }] = await Promise.all([
    readBilling(),
    projectSources(project),
  ]);
  const billed = billedSources(records, project);
  return sources.filter(({ id }) => !billed.has(id));
}

export async function getInvoice(actor: unknown, id: string) {
  requireBilling(actor);
  const { records } = await readBilling();
  return records.invoices.find((invoice) => invoice.id === id) ?? null;
}

async function buildInvoicePreview(
  records: BillingRecords,
  input: ReturnType<typeof previewInvoiceInput.parse>,
  reviewedRevision?: string,
) {
  const issuedOn = invoiceIssueDate();
  const { profile, revision } = issuerSettings(records, input.issuer);
  if (revision !== input.issuerRevision)
    throw new BillingError(
      'The issuer profile changed. Reload and review it before issuing.',
      409,
    );
  const issuerProblem = invoiceIssuerProblem(
    input.issuer,
    profile,
    input.language,
    issuedOn,
  );
  if (issuerProblem) throw new BillingError(issuerProblem);
  if (!invoiceTaxOptions(profile).includes(input.taxTreatment))
    throw new BillingError(
      'Choose a tax treatment allowed by this issuer’s registrations.',
    );

  const requested = new Set(input.sources);
  if (!requested.size && !input.advance && !input.customLines?.length)
    throw new BillingError('Select billable work or add an invoice line.');
  const billed = billedSources(records, input.project);
  if (
    requested.size !== input.sources.length ||
    input.sources.some((id) => billed.has(id))
  )
    throw new BillingError('At least one selected item has already been invoiced.', 409);

  const { customerId, sources } = await projectSources(
    input.project,
    input.language,
    requested.size > 0,
  );
  if (input.advance && !customerId)
    throw new BillingError('Link the project to a customer before invoicing an advance.');

  const overrides = new Map<string, number>();
  for (const override of input.overrides ?? []) {
    if (!requested.has(override.sourceId) || overrides.has(override.sourceId))
      throw new BillingError(
        'Each override must refer to a different selected time entry.',
      );
    overrides.set(override.sourceId, override.minutes);
  }
  const selectedSources = sources.filter(({ id }) => requested.has(id));
  if (
    selectedSources.length !== requested.size ||
    new Set(selectedSources.map(({ id }) => id)).size !== requested.size
  )
    throw new BillingError(
      'Some selected work is no longer available. Reload and review it.',
      409,
    );

  const sourceLines: InvoiceLine[] = selectedSources.map((source) => {
    const override = overrides.get(source.id);
    if (source.minutes === undefined || source.rateCents === undefined) {
      if (override !== undefined)
        throw new BillingError('Only hourly items support overrides.');
      return {
        description: source.description,
        amountCents: source.amountCents,
        sourceId: source.id,
      };
    }
    const minutes = override ?? source.minutes;
    return {
      description: source.description,
      sourceId: source.id,
      sourceMinutes: source.minutes,
      loggedMinutes: source.loggedMinutes ?? source.minutes,
      minutes,
      rateCents: source.rateCents,
      amountCents: Math.round((minutes * source.rateCents) / 60),
    };
  });

  const due = new Date(issuedOn + 'T00:00:00Z');
  due.setUTCDate(due.getUTCDate() + profile.paymentDays);
  function finalize(workLines: InvoiceLine[]) {
    const lines: InvoiceLine[] = [...workLines, ...(input.customLines ?? [])];
    const workCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
    if (input.advance) lines.push({ ...input.advance, kind: 'advance' });
    const amounts = invoiceAmounts(
      workCents + (input.advance?.amountCents ?? 0),
      input.taxTreatment,
    );
    if (amounts.subtotalCents <= 0)
      throw new BillingError('The invoice subtotal must be positive.');
    // The advance inherits the invoice's tax rounding.
    const advanceCents =
      amounts.totalCents - invoiceAmounts(workCents, input.taxTreatment).totalCents;
    const draft = {
      profile,
      ...(customerId ? { customerId } : {}),
      issuedOn,
      dueOn: due.toISOString().slice(0, 10),
      lines,
      advanceCents,
      ...amounts,
    };
    const previewRevision = createHash('sha256')
      .update(JSON.stringify([input, draft]))
      .digest('hex');
    return { ...draft, previewRevision };
  }

  // Hourly projects use one confirmed rate for all of their selected entries.
  const rateCents = sourceLines[0]?.rateCents;
  if (rateCents === undefined) return finalize(sourceLines);
  const minutes = sourceLines.reduce((sum, line) => sum + (line.minutes ?? 0), 0);
  const grouped = finalize([
    {
      description: developmentLineDescription(input.language),
      minutes,
      rateCents,
      amountCents: Math.round((minutes * rateCents) / 60),
      hourSources: sourceLines.flatMap(({ sourceId, loggedMinutes, sourceMinutes }) =>
        sourceId && loggedMinutes !== undefined && sourceMinutes !== undefined
          ? [{ id: sourceId, loggedMinutes, availableMinutes: sourceMinutes }]
          : [],
      ),
    },
  ]);
  // Allow an unchanged, previously reviewed draft to issue exactly as reviewed.
  if (
    reviewedRevision &&
    reviewedRevision !== grouped.previewRevision &&
    !input.customLines?.length
  ) {
    const previous = finalize(sourceLines);
    if (reviewedRevision === previous.previewRevision) return previous;
  }
  return grouped;
}

const indexDraft = `
local current = redis.call('GET', KEYS[1]) or ''
if current ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[4])
redis.call('PERSIST', KEYS[2])
return 1`;

type StoredDraft = {
  owner: string;
  draft: InvoiceDraft & { previewRevision: string };
  updatedAt?: string;
  expiresAt?: string;
};

function draftSavedAt(updatedAt?: string, expiresAt?: string) {
  return (
    updatedAt ??
    (expiresAt
      ? new Date(Date.parse(expiresAt) - 7 * 24 * 60 * 60 * 1000).toISOString()
      : undefined)
  );
}

function draftIndex(owner: string) {
  const scope = createHash('sha256').update(owner).digest('hex');
  return key + ':drafts:{' + scope + '}';
}

function indexedDraftKey(owner: string, id: string) {
  return draftIndex(owner) + ':draft:' + id;
}

async function readInvoiceDrafts(owner: string) {
  const ids: string[] = await redisCommand(['ZREVRANGE', draftIndex(owner), 0, -1]);
  if (!ids.length) return [];
  const values: (string | null)[] = await redisCommand([
    'MGET',
    ...ids.map((id) => indexedDraftKey(owner, id)),
  ]);
  return values.flatMap((value, index) => {
    if (!value) return [];
    const entry: StoredDraft = JSON.parse(value);
    return entry.owner === owner ? [{ ...entry, id: ids[index] }] : [];
  });
}

function savedDraft(
  id: string,
  { draft, updatedAt, expiresAt }: StoredDraft,
): SavedInvoiceDraft {
  return {
    ...draft,
    draftId: id,
    previewPath: invoiceDraftPath(id),
    draftPath: invoiceDraftEditPath(id),
    updatedAt: draftSavedAt(updatedAt, expiresAt) ?? draft.issuedOn,
    ...(expiresAt ? { previewExpiresAt: expiresAt } : {}),
  };
}

async function readStoredDraft(owner: string, id: string) {
  const raw: string | null = await redisCommand(['GET', indexedDraftKey(owner, id)]);
  const value = raw ?? (await redisCommand(['GET', key + ':draft:' + id]));
  const stored: StoredDraft | null = value ? JSON.parse(value) : null;
  return { raw: raw ?? '', stored: stored?.owner === owner ? stored : null };
}

export async function previewInvoice(actor: unknown, payload: unknown) {
  const owner = requireBilling(actor);
  const { draftId, draftRevision } = saveInvoiceDraftInput.parse(payload);
  if (Boolean(draftId) !== Boolean(draftRevision))
    throw new BillingError('Use the draft ID and its current preview revision together.');
  const input = previewInvoiceInput.parse(payload);
  const { records } = await readBilling();
  const draft = { input, ...(await buildInvoicePreview(records, input)) };
  const id =
    draftId ??
    createHmac('sha256', authSecret())
      .update(JSON.stringify(['nomasoft:invoice-draft:v1', owner, draft.previewRevision]))
      .digest('hex');
  const { raw, stored } = await readStoredDraft(owner, id);
  if (
    records.invoices.some(
      (invoice) =>
        invoice.input.draftId === id ||
        (stored && invoice.input.previewRevision === stored.draft.previewRevision),
    )
  )
    throw new BillingError('This draft has already been issued.', 409);
  if (draftId && !stored) throw new BillingError('Invoice draft not found.', 404);
  if (
    stored &&
    draft.previewRevision === stored.draft.previewRevision &&
    stored.updatedAt
  )
    return savedDraft(id, stored);
  if (stored && stored.draft.previewRevision !== (draftRevision ?? draft.previewRevision))
    throw new BillingError('This draft changed. Reload it before saving edits.', 409);

  const now = Date.now();
  const entry: StoredDraft = { owner, draft, updatedAt: new Date(now).toISOString() };
  const saved = await redisCommand([
    'EVAL',
    indexDraft,
    2,
    indexedDraftKey(owner, id),
    draftIndex(owner),
    raw,
    JSON.stringify(entry),
    now,
    id,
  ]);
  if (!saved)
    throw new BillingError('This draft changed. Reload it before saving edits.', 409);
  return savedDraft(id, entry);
}

export async function getInvoiceDraft(actor: unknown, id: string) {
  const owner = requireBilling(actor);
  if (!isInvoiceDraftId(id)) return null;
  const { stored } = await readStoredDraft(owner, id);
  return stored ? savedDraft(id, stored) : null;
}

export async function getOpenInvoiceDraft(actor: unknown, id: string) {
  const owner = requireBilling(actor);
  const [draft, { records }] = await Promise.all([
    getInvoiceDraft(owner, id),
    readBilling(),
  ]);
  if (!draft) return null;
  const issued = records.invoices.find(
    ({ input }) =>
      input.draftId === id || input.previewRevision === draft.previewRevision,
  );
  return issued ? null : draft;
}

export async function issueInvoice(
  actor: unknown,
  payload: unknown,
  publication?: { recipient: string | null },
) {
  const issuedBy = requireBilling(actor);
  const input = issueInvoiceInput.parse(payload);
  if (publication) authSecret();
  if (publication?.recipient && publication.recipient !== input.recipientEmail)
    throw new BillingError('Confirm the recipient saved on the invoice draft.');

  for (let attempt = 0; attempt < 4; attempt++) {
    const { raw, records } = await readBilling();
    const previous = records.invoices.find(({ id }) => id === input.requestId);
    if (previous) {
      if (
        JSON.stringify(issueInvoiceInput.parse(previous.input)) ===
          JSON.stringify(input) &&
        previous.publication?.recipient === publication?.recipient
      )
        return previous;
      throw new BillingError('This issuance request was already used.', 409);
    }
    if (input.draftId) {
      if (records.invoices.some((invoice) => invoice.input.draftId === input.draftId))
        throw new BillingError('This draft has already been issued.', 409);
      const { stored } = await readStoredDraft(issuedBy, input.draftId);
      if (!stored || stored.draft.previewRevision !== input.previewRevision)
        throw new BillingError(
          'This draft changed. Open the saved draft and review it before issuing.',
          409,
        );
    }
    const { previewRevision, ...draft } = await buildInvoicePreview(
      records,
      previewInvoiceInput.parse(input),
      input.previewRevision,
    );
    if (
      draft.subtotalCents !== input.expectedSubtotalCents ||
      ((input.advance ||
        input.customLines?.length ||
        input.overrides?.length ||
        input.previewRevision) &&
        input.previewRevision !== previewRevision)
    )
      throw new BillingError(
        'The invoice changed. Reload and review it before issuing.',
        409,
      );

    const sequence =
      records.invoices.filter((invoice) => invoice.input.issuer === input.issuer).length +
      1;
    const invoice: Invoice = {
      ...draft,
      id: input.requestId,
      number: draft.profile.prefix + '-' + String(sequence).padStart(4, '0'),
      input,
      issuedBy,
    };
    if (publication) {
      const deliveryRevision = randomUUID();
      invoice.delivery = {
        revision: deliveryRevision,
        publicKey: randomUUID(),
        balanceCents: invoice.totalCents,
        interacUrl: '',
      };
      invoice.publication = { ...publication, deliveryRevision };
    }
    if (records.invoices.some(({ number }) => number === invoice.number))
      throw new BillingError(
        'This invoice number is already in use. Choose a different issuer prefix.',
      );
    records.invoices.push(invoice);
    if (await redisCommand(['EVAL', saveIfCurrent, 1, key, raw, JSON.stringify(records)]))
      return invoice;
  }
  throw new BillingError('Billing records changed. Try issuing again.', 409);
}

function publicInvoiceSignature(invoiceId: string, publicKey: string) {
  return createHmac('sha256', authSecret())
    .update('nomasoft:invoice-link:v1:' + invoiceId + ':' + publicKey)
    .digest('base64url');
}

export function publicInvoiceUrl(invoice: Invoice) {
  const publicKey = invoice.voidedAt ? null : invoice.delivery?.publicKey;
  if (!publicKey) return null;
  const signature = publicInvoiceSignature(invoice.id, publicKey);
  return 'https://nomasoft.dev/pay/' + invoice.id + '.' + publicKey + '.' + signature;
}

export async function readPublicInvoice(token: string) {
  const match = /^([\da-f-]{36})\.([\da-f-]{36})\.([\w-]{43})$/.exec(token);
  if (!match) return null;
  const [, id, publicKey, signature] = match;
  const expected = publicInvoiceSignature(id, publicKey);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const { records } = await readBilling();
  const invoice = records.invoices.find((item) => item.id === id);
  if (!invoice?.delivery || invoice.voidedAt || invoice.delivery.publicKey !== publicKey)
    return null;
  return invoice;
}

export function invoiceDeliveryView(invoice: Invoice) {
  return {
    revision: invoice.delivery?.revision ?? '',
    customerUrl: publicInvoiceUrl(invoice),
    balanceCents: invoiceBalanceCents(invoice),
    collectibleCents: invoiceCollectibleCents(invoice),
    creditCents: invoiceCreditCents(invoice),
    paymentStatus: invoicePaymentStatus(invoice),
    interacUrl: invoice.delivery?.interacUrl ?? '',
    emailReceipts: invoice.emailReceipts ?? [],
  };
}

export async function getInvoiceDelivery(actor: unknown, invoiceId: string) {
  const invoice = await getInvoice(actor, invoiceId);
  if (!invoice) throw new BillingError('Invoice not found.', 404);
  return invoiceDeliveryView(invoice);
}

export async function saveInvoiceDelivery(actor: unknown, input: unknown) {
  const changedBy = requireBilling(actor);
  const data = invoiceDeliveryInput.parse(input);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { records, raw } = await readBilling();
    const invoice = records.invoices.find((item) => item.id === data.invoiceId);
    if (!invoice) throw new BillingError('Invoice not found.', 404);
    if (invoice.voidedAt) throw new BillingError('This invoice is void.', 409);
    const prior = invoice.delivery;
    const same =
      prior &&
      Boolean(prior.publicKey) === data.enabled &&
      prior.balanceCents === data.balanceCents &&
      prior.interacUrl === data.interacUrl;
    if (same) return invoiceDeliveryView(invoice);
    if ((prior?.revision ?? '') !== data.revision)
      throw new BillingError(
        'Payment settings changed. Reload the invoice before saving.',
        409,
      );
    const recordedCents = (invoice.payments ?? []).reduce(
      (total, item) => total + item.cents,
      0,
    );
    if (data.balanceCents > invoiceCollectibleCents(invoice) - recordedCents)
      throw new BillingError(
        recordedCents
          ? 'The balance cannot exceed the total after recorded payments and credits.'
          : 'The balance cannot exceed the total after credits.',
      );
    if (invoice.advanceCents && data.balanceCents > 0) {
      const advance = advanceView(records, invoice);
      if (
        advance.appliedCents ||
        (advance.refundedCents > 0 && advance.refundedCents < advance.advanceCents)
      )
        throw new BillingError(
          'Resolve the advance’s applied credits or remaining refunds before reopening payment.',
          409,
        );
    }
    if (data.interacUrl && data.balanceCents === 0)
      throw new BillingError('Clear the payment request link when the balance is zero.');
    if (
      prior?.interacUrl &&
      data.interacUrl === prior.interacUrl &&
      data.balanceCents !== prior.balanceCents
    )
      throw new BillingError(
        'Provide a new payment request link for the updated balance, or clear the previous one.',
      );
    const delivery: InvoiceDelivery = {
      revision: randomUUID(),
      publicKey: data.enabled ? (prior?.publicKey ?? randomUUID()) : null,
      balanceCents: data.balanceCents,
      interacUrl: data.interacUrl,
    };
    if (invoiceBalanceCents(invoice) !== data.balanceCents)
      (invoice.balanceHistory ??= []).push({
        at: new Date().toISOString(),
        actor: changedBy,
        balanceCents: data.balanceCents,
      });
    invoice.delivery = delivery;
    if (await redisCommand(['EVAL', saveIfCurrent, 1, key, raw, JSON.stringify(records)]))
      return invoiceDeliveryView(invoice);
  }
  throw new BillingError('Payment settings changed. Try again.', 409);
}

export function invoiceInteracUrl(invoice: Invoice) {
  const delivery = invoice.delivery;
  if (!delivery?.balanceCents || !delivery.interacUrl) return null;
  return interacPaymentUrl.safeParse(delivery.interacUrl).success
    ? delivery.interacUrl
    : null;
}

async function updateInvoice<T>(
  actor: unknown,
  id: string,
  apply: (invoice: Invoice, records: BillingRecords) => T | Promise<T>,
) {
  requireBilling(actor);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { records, raw } = await readBilling();
    const invoice = records.invoices.find((item) => item.id === id);
    if (!invoice) throw new BillingError('Invoice not found.', 404);
    const result = await apply(invoice, records);
    const next = JSON.stringify(records);
    if (next === raw || (await redisCommand(['EVAL', saveIfCurrent, 1, key, raw, next])))
      return result;
  }
  throw new BillingError('Invoice changed. Reload and try again.', 409);
}

export async function recordInvoicePayment(actor: unknown, input: unknown) {
  const recordedBy = requireBilling(actor);
  const data = payment.parse(input);
  const invoiceId = data.invoiceId;
  if (!invoiceId || data.invoiceRevision === undefined)
    throw new BillingError('Choose an invoice and use its current payment revision.');
  const board = await crmRecords();
  const project = board.engagements.find(({ id }) => id === data.engagementId);
  if (!project || !acceptsPayments(project.model))
    throw new BillingError('This project cannot accept payments.');
  if (board.payments.some(({ id, invoiceId }) => id === data.id && !invoiceId))
    throw new BillingError('This payment request was already used.', 409);

  return updateInvoice(recordedBy, invoiceId, async (invoice, records) => {
    if (
      invoice.input.project !== project.id ||
      (invoice.customerId && invoice.customerId !== project.customerId)
    )
      throw new BillingError('Choose an invoice for this project and customer.', 409);
    const previous = records.invoices
      .flatMap(({ payments }) => payments ?? [])
      .find(({ id }) => id === data.id);
    if (previous) {
      if (JSON.stringify(payment.parse(previous)) === JSON.stringify(data)) return;
      throw new BillingError('This payment request was already used.', 409);
    }
    if (
      records.invoices.some((item) =>
        item.deletedPayments?.some(({ payment }) => payment.id === data.id),
      )
    )
      throw new BillingError('This payment was deleted. Use a different payment ID.', 409);
    if (invoice.voidedAt) throw new BillingError('This invoice is void.', 409);
    if ((invoice.delivery?.revision ?? '') !== data.invoiceRevision)
      throw new BillingError(
        'The invoice balance changed. Reopen the payment form.',
        409,
      );
    const remaining = invoiceBalanceCents(invoice) - data.cents;
    if (remaining < 0)
      throw new BillingError('The payment cannot exceed the invoice balance.', 409);

    const coveredHours: Payment['coveredHours'] = [];
    if (remaining === 0 && invoice.input.sources.length) {
      for (const { sourceId, loggedMinutes, hourSources } of invoice.lines) {
        for (const source of hourSources ?? [])
          coveredHours.push({ id: source.id, minutes: source.loggedMinutes });
        if (sourceId && loggedMinutes !== undefined)
          coveredHours.push({ id: sourceId, minutes: loggedMinutes });
      }
      const known = new Set(
        invoice.lines.flatMap(({ sourceId, hourSources }) =>
          hourSources ? hourSources.map(({ id }) => id) : [sourceId],
        ),
      );
      const legacy = new Set(invoice.input.sources.filter((id) => !known.has(id)));
      if (legacy.size && project.model === 'Hourly') {
        for (const { engagementId, id, minutes } of await readTrackedHours()) {
          if (engagementId === project.id && legacy.has(id))
            coveredHours.push({ id, minutes });
        }
      }
    }

    const recordedAt = new Date().toISOString();
    (invoice.payments ??= []).push({
      ...data,
      coveredHours: coveredHours.length ? coveredHours : undefined,
      actor: recordedBy,
      recordedAt,
    });
    (invoice.balanceHistory ??= []).push({
      at: recordedAt,
      actor: recordedBy,
      balanceCents: remaining,
    });
    updateInvoiceBalance(invoice, remaining);
  });
}

export async function deleteInvoicePayment(actor: unknown, input: unknown) {
  const deletedBy = requireBilling(actor);
  const { invoiceId, paymentId, engagementId } = deletePayment.parse(input);
  if (!invoiceId) throw new BillingError('Choose the linked invoice.');
  return updateInvoice(actor, invoiceId, (invoice, records) => {
    if (invoice.input.project !== engagementId)
      throw new BillingError('Choose an invoice for this project.', 409);
    if (invoice.deletedPayments?.some(({ payment }) => payment.id === paymentId))
      return;
    const recorded = invoice.payments?.find(({ id }) => id === paymentId);
    if (!recorded) throw new BillingError('Payment not found on this invoice.', 404);

    if (invoice.advanceCents) {
      const advance = advanceView(records, invoice);
      if (advance.appliedCents || advance.refundedCents)
        throw new BillingError(
          'Resolve applied advance credits or recorded refunds before deleting this payment.',
          409,
        );
    }

    const balanceCents = invoiceBalanceCents(invoice) + recorded.cents;
    const deletedAt = new Date().toISOString();
    (invoice.deletedPayments ??= []).push({ payment: recorded, deletedAt, deletedBy });
    // Any remaining payments are now partial and no longer cover the invoice's hours.
    invoice.payments = (invoice.payments ?? [])
      .filter(({ id }) => id !== paymentId)
      .map(({ coveredHours, ...payment }) => payment);
    (invoice.balanceHistory ??= []).push({ at: deletedAt, actor: deletedBy, balanceCents });
    updateInvoiceBalance(invoice, balanceCents);
  });
}

export async function editInvoice(actor: unknown, input: unknown) {
  const editedBy = requireBilling(actor);
  const { invoiceId, revision, details } = editInvoiceInput.parse(input);
  return updateInvoice(actor, invoiceId, (invoice) => {
    if (invoice.voidedAt) throw new BillingError('A void invoice cannot be edited.', 409);
    if (JSON.stringify(invoiceDetails(invoice)) === JSON.stringify(details))
      return invoice;
    if ((invoice.documentRevision ?? '') !== revision)
      throw new BillingError('The invoice changed. Reload before editing.', 409);
    if (details.lineDescriptions.length !== invoice.lines.length)
      throw new BillingError(
        'Keep the existing invoice lines when editing descriptions.',
      );
    (invoice.edits ??= []).push({
      at: new Date().toISOString(),
      actor: editedBy,
      details,
    });
    invoice.documentRevision = randomUUID();
    if (invoice.delivery) invoice.delivery.revision = randomUUID();
    return invoice;
  });
}

export async function voidInvoice(actor: unknown, input: unknown) {
  const voidedBy = requireBilling(actor);
  const { invoiceId, revision } = invoiceDocumentRevision.parse(input);
  return updateInvoice(actor, invoiceId, (invoice, records) => {
    if (invoice.voidedAt) return { id: invoice.id, voidedAt: invoice.voidedAt };
    if ((invoice.documentRevision ?? '') !== revision)
      throw new BillingError('The invoice changed. Reload before voiding.', 409);
    if (invoice.advanceCents) {
      const advance = advanceView(records, invoice);
      if (
        advance.appliedCents ||
        advance.availableCents ||
        invoiceBalanceCents(invoice) <
          invoiceCollectibleCents(invoice) - advance.refundedCents
      )
        throw new BillingError(
          'Resolve the advance payment and credits before voiding this invoice.',
          409,
        );
    }
    if (
      invoiceCreditCents(invoice) &&
      invoiceBalanceCents(invoice) < invoiceCollectibleCents(invoice)
    )
      throw new BillingError(
        'Reconcile the payment before voiding this invoice and releasing its credits.',
        409,
      );
    invoice.voidedAt = new Date().toISOString();
    invoice.voidedBy = voidedBy;
    invoice.documentRevision = randomUUID();
    if (invoice.delivery) {
      invoice.delivery.publicKey = null;
      invoice.delivery.revision = randomUUID();
    }
    return { id: invoice.id, voidedAt: invoice.voidedAt };
  });
}

function invoicePaymentStatus(invoice: Invoice) {
  if (invoice.voidedAt) return 'void';
  const balance = invoiceBalanceCents(invoice);
  if (balance === 0) return 'settled';
  return balance < invoice.totalCents ? 'partial' : 'unpaid';
}

function advanceView(records: BillingRecords, invoice: Invoice) {
  const funded = Boolean(
    invoice.advanceCents && !invoice.voidedAt && invoiceBalanceCents(invoice) === 0,
  );
  const appliedCents = records.invoices
    .filter((target) => !target.voidedAt)
    .flatMap((target) => target.advanceApplications ?? [])
    .reduce(
      (sum, application) =>
        sum + (application.advanceId === invoice.id ? application.amountCents : 0),
      0,
    );
  const refundedCents = (invoice.advanceRefunds ?? []).reduce(
    (sum, refund) => sum + refund.amountCents,
    0,
  );
  return {
    id: invoice.id,
    number: invoice.number,
    issuer: invoice.input.issuer,
    project: invoice.input.project,
    customerId: invoice.customerId,
    currency: invoice.profile.currency,
    advanceCents: invoice.advanceCents ?? 0,
    availableCents: funded
      ? (invoice.advanceCents ?? 0) - appliedCents - refundedCents
      : 0,
    appliedCents,
    refundedCents,
    funded,
    revision: invoice.delivery?.revision ?? '',
    voidedAt: invoice.voidedAt,
  };
}

export async function listAdvances(
  actor: unknown,
  filters: { project?: string; issuer?: IssuerId; invoiceId?: string } = {},
) {
  requireBilling(actor);
  const { records } = await readBilling();
  return records.invoices
    .filter(
      (invoice) =>
        invoice.advanceCents &&
        (!filters.project || invoice.input.project === filters.project) &&
        (!filters.issuer || invoice.input.issuer === filters.issuer) &&
        (!filters.invoiceId || invoice.id === filters.invoiceId),
    )
    .reverse()
    .map((invoice) => advanceView(records, invoice));
}

export async function getInvoiceWithAdvances(actor: unknown, invoiceId: string) {
  requireBilling(actor);
  const { records } = await readBilling();
  const index = records.invoices.findIndex((item) => item.id === invoiceId);
  const invoice = records.invoices[index];
  if (!invoice) return null;
  const advance = invoice.advanceCents ? advanceView(records, invoice) : null;
  const available =
    advance || invoice.voidedAt || !invoiceBalanceCents(invoice)
      ? []
      : records.invoices
          .slice(0, index)
          .filter((item) => item.advanceCents && sameCreditAccount(item, invoice))
          .map((item) => advanceView(records, item))
          .filter((item) => item.availableCents > 0);
  return { invoice, advance, available };
}

function sameCreditAccount(advance: Invoice, invoice: Invoice) {
  return Boolean(
    advance.customerId &&
      advance.customerId === invoice.customerId &&
      advance.input.project === invoice.input.project &&
      advance.input.issuer === invoice.input.issuer &&
      advance.profile.currency === invoice.profile.currency,
  );
}

function updateInvoiceBalance(invoice: Invoice, balanceCents: number) {
  invoice.documentRevision = randomUUID();
  invoice.delivery = {
    revision: randomUUID(),
    publicKey: invoice.delivery?.publicKey ?? null,
    balanceCents,
    interacUrl: '',
  };
}

export async function applyAdvance(actor: unknown, input: unknown) {
  const appliedBy = requireBilling(actor);
  const data = applyAdvanceInput.parse(input);
  return updateInvoice(actor, data.invoiceId, (invoice, records) => {
    const prior = invoice.advanceApplications?.find(
      ({ requestId }) => requestId === data.requestId,
    );
    if (prior) {
      if (prior.advanceId === data.advanceId && prior.amountCents === data.amountCents)
        return invoice;
      throw new BillingError('This credit request was already used.', 409);
    }
    if (invoice.voidedAt || invoice.advanceCents)
      throw new BillingError(
        'Apply credit to an active invoice without a new advance.',
        409,
      );
    if ((invoice.delivery?.revision ?? '') !== data.revision)
      throw new BillingError(
        'The invoice balance changed. Reload before applying credit.',
        409,
      );
    const advanceIndex = records.invoices.findIndex((item) => item.id === data.advanceId);
    const advance = records.invoices[advanceIndex];
    if (
      !advance ||
      advanceIndex >= records.invoices.indexOf(invoice) ||
      !sameCreditAccount(advance, invoice)
    )
      throw new BillingError(
        'Advance credit is unavailable for this customer, project and issuer.',
        409,
      );
    if (data.amountCents > advanceView(records, advance).availableCents)
      throw new BillingError(
        'The requested credit exceeds the available advance balance.',
        409,
      );
    const balance = invoiceBalanceCents(invoice);
    if (data.amountCents > balance)
      throw new BillingError('The requested credit exceeds the invoice balance.', 409);
    (invoice.advanceApplications ??= []).push({
      advanceId: data.advanceId,
      requestId: data.requestId,
      amountCents: data.amountCents,
      at: new Date().toISOString(),
      actor: appliedBy,
    });
    updateInvoiceBalance(invoice, balance - data.amountCents);
    return invoice;
  });
}

export async function refundAdvance(actor: unknown, input: unknown) {
  const refundedBy = requireBilling(actor);
  const data = refundAdvanceInput.parse(input);
  return updateInvoice(actor, data.invoiceId, (invoice, records) => {
    const prior = invoice.advanceRefunds?.find(
      ({ requestId }) => requestId === data.requestId,
    );
    if (prior) {
      if (prior.reference === data.reference && prior.amountCents === data.amountCents)
        return advanceView(records, invoice);
      throw new BillingError('This refund request was already used.', 409);
    }
    if ((invoice.delivery?.revision ?? '') !== data.revision)
      throw new BillingError(
        'The advance changed. Reload before recording the refund.',
        409,
      );
    if (invoice.advanceRefunds?.some(({ reference }) => reference === data.reference))
      throw new BillingError(
        'This refund reference was already recorded on the advance.',
        409,
      );
    if (data.amountCents > advanceView(records, invoice).availableCents)
      throw new BillingError('The refund exceeds the unused advance balance.', 409);
    (invoice.advanceRefunds ??= []).push({
      requestId: data.requestId,
      reference: data.reference,
      amountCents: data.amountCents,
      at: new Date().toISOString(),
      actor: refundedBy,
    });
    updateInvoiceBalance(invoice, invoiceBalanceCents(invoice));
    return advanceView(records, invoice);
  });
}

export async function saveInvoiceEmailReceipt(
  actor: unknown,
  invoiceId: string,
  receipt: InvoiceEmailReceipt,
) {
  return updateInvoice(actor, invoiceId, (invoice) => {
    const receipts = (invoice.emailReceipts ??= []);
    const previous = receipts.find((item) => item.requestId === receipt.requestId);
    if (previous) return previous;
    receipts.push(receipt);
    return receipt;
  });
}
