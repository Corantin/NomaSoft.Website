import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { redisCommand } from './redis';
import { authSecret, canManageBilling } from './identity';
import { crmRecords } from './board-store';
import { readTrackedHours } from './hours';
import { coveredMinutesByEntry } from './model';
import {
  defaultIssuer,
  editInvoiceInput,
  invoiceDocumentRevision,
  invoiceDetails,
  type InvoiceEmailReceipt,
  issueInvoiceInput,
  interacPaymentUrl,
  invoiceDeliveryInput,
  type InvoiceDelivery,
  invoicePaymentInstructions,
  type InvoiceLanguage,
  invoiceAmounts,
  saveIssuerInput,
  supportsInvoice,
  type Invoice,
  type IssuerId,
  type IssuerSettings,
} from './billing-model';

type BillingRecords = {
  issuers: Partial<Record<IssuerId, IssuerSettings>>;
  invoices: Invoice[];
};

const key = 'nomasoft:crm:billing:' + (process.env.VERCEL_ENV || process.env.NODE_ENV);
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
}

async function readBilling() {
  const raw: string | null = await redisCommand(['GET', key]);
  const records: BillingRecords = raw ? JSON.parse(raw) : { issuers: {}, invoices: [] };
  return { raw: raw ?? '', records };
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
  requireBilling(actor);
  const [{ records }, board] = await Promise.all([readBilling(), crmRecords()]);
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
    invoices: [...records.invoices].reverse().map((invoice) => ({
      id: invoice.id,
      number: invoice.number,
      issuedOn: invoice.issuedOn,
      customerName: invoiceDetails(invoice).customerName,
      totalCents: invoice.totalCents,
      currency: invoice.profile.currency,
      voidedAt: invoice.voidedAt,
      documentRevision: invoice.documentRevision ?? '',
    })),
  };
}

async function projectSources(projectId: string, language: InvoiceLanguage = 'fr') {
  const board = await crmRecords();
  const project = board.engagements.find(({ id }) => id === projectId);
  if (!project) throw new BillingError('Project not found.', 404);
  if (project.model === 'Fixed installments') {
    return board.charges
      .filter((charge) => charge.engagementId === projectId && !charge.issued)
      .map(({ id, label, cents }) => ({
        id,
        description: label,
        selectionLabel: label,
        amountCents: cents,
      }));
  }
  if (project.model !== 'Hourly')
    throw new BillingError('Choose an hourly or fixed-installment project.');
  const rateCents = project.hourlyRateCents;
  if (!rateCents)
    throw new BillingError('Set the project’s confirmed hourly rate before invoicing.');
  const covered = coveredMinutesByEntry(projectId, board.payments);
  const service = language === 'en' ? 'Professional services' : 'Services professionnels';
  return (await readTrackedHours()).flatMap((entry) => {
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
        rateCents,
      },
    ];
  });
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
  const [{ records }, sources] = await Promise.all([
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

function issueDate() {
  const parts = new Intl.DateTimeFormat('fr-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join('-');
}

export async function issueInvoice(actor: unknown, payload: unknown) {
  requireBilling(actor);
  const input = issueInvoiceInput.parse(payload);
  const issuedOn = issueDate();
  let available: Awaited<ReturnType<typeof projectSources>> | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const { raw, records } = await readBilling();
    const previous = records.invoices.find(({ id }) => id === input.requestId);
    if (previous) {
      if (
        JSON.stringify(issueInvoiceInput.parse(previous.input)) === JSON.stringify(input)
      )
        return previous;
      throw new BillingError('This issuance request was already used.', 409);
    }

    const { profile, revision } = issuerSettings(records, input.issuer);
    if (revision !== input.issuerRevision)
      throw new BillingError(
        'The issuer profile changed. Reload and review it before issuing.',
        409,
      );
    if (
      !profile.legalName ||
      !profile.address ||
      !profile.billingEmail ||
      !invoicePaymentInstructions(profile, input.language)
    )
      throw new BillingError(
        'Complete the issuer’s legal details and payment instructions first.',
      );
    if (
      input.issuer === 'nomasoft-inc' &&
      (!profile.neq || !profile.incorporatedOn || profile.incorporatedOn > issuedOn)
    )
      throw new BillingError(
        'Enter the corporation’s NEQ and effective incorporation date first.',
      );
    const registrations = [profile.gst, profile.qst];
    if (
      registrations.some(
        (tax) =>
          tax.status === 'pending' ||
          (tax.status === 'registered' && tax.effectiveOn > issuedOn),
      )
    )
      throw new BillingError(
        'Confirm the issuer’s tax registrations effective on the invoice date.',
      );
    const registered = registrations.every((tax) => tax.status === 'registered');
    const unregistered = registrations.every((tax) => tax.status === 'not-registered');
    if (input.taxTreatment === 'quebec-standard' && !registered)
      throw new BillingError('Québec standard tax requires both registrations.');
    if (input.taxTreatment === 'no-tax-collected' && !unregistered)
      throw new BillingError(
        'Use this tax treatment only when neither registration applies.',
      );

    const requested = new Set(input.sources);
    const billed = billedSources(records, input.project);
    if (
      requested.size !== input.sources.length ||
      input.sources.some((id) => billed.has(id))
    )
      throw new BillingError(
        'At least one selected item has already been invoiced.',
        409,
      );
    available ??= await projectSources(input.project, input.language);
    const lines = available
      .filter(({ id }) => requested.has(id))
      .map(({ id, selectionLabel, ...line }) => line);
    if (lines.length !== requested.size)
      throw new BillingError(
        'Some selected work is no longer available. Reload and review it.',
        409,
      );

    const subtotalCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
    if (subtotalCents !== input.expectedSubtotalCents)
      throw new BillingError(
        'The selected hours or rates changed. Reload and review the new subtotal.',
        409,
      );
    const due = new Date(issuedOn + 'T00:00:00Z');
    due.setUTCDate(due.getUTCDate() + profile.paymentDays);
    const sequence =
      records.invoices.filter((invoice) => invoice.input.issuer === input.issuer).length +
      1;
    const invoice: Invoice = {
      id: input.requestId,
      number: profile.prefix + '-' + String(sequence).padStart(4, '0'),
      issuedOn,
      dueOn: due.toISOString().slice(0, 10),
      profile,
      input,
      lines,
      ...invoiceAmounts(subtotalCents, input.taxTreatment),
    };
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
    balanceCents: invoice.delivery?.balanceCents ?? null,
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
  requireBilling(actor);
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
    if (data.balanceCents > invoice.totalCents)
      throw new BillingError('The balance cannot exceed the invoice total.');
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
  apply: (invoice: Invoice) => T,
) {
  requireBilling(actor);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { records, raw } = await readBilling();
    const invoice = records.invoices.find((item) => item.id === id);
    if (!invoice) throw new BillingError('Invoice not found.', 404);
    const result = apply(invoice);
    const next = JSON.stringify(records);
    if (next === raw || (await redisCommand(['EVAL', saveIfCurrent, 1, key, raw, next])))
      return result;
  }
  throw new BillingError('Invoice changed. Reload and try again.', 409);
}

export async function editInvoice(actor: unknown, input: unknown) {
  requireBilling(actor);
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
    (invoice.edits ??= []).push({ at: new Date().toISOString(), details });
    invoice.documentRevision = randomUUID();
    if (invoice.delivery) invoice.delivery.revision = randomUUID();
    return invoice;
  });
}

export async function voidInvoice(actor: unknown, input: unknown) {
  requireBilling(actor);
  const { invoiceId, revision } = invoiceDocumentRevision.parse(input);
  return updateInvoice(actor, invoiceId, (invoice) => {
    if (invoice.voidedAt) return { id: invoice.id, voidedAt: invoice.voidedAt };
    if ((invoice.documentRevision ?? '') !== revision)
      throw new BillingError('The invoice changed. Reload before voiding.', 409);
    invoice.voidedAt = new Date().toISOString();
    invoice.documentRevision = randomUUID();
    if (invoice.delivery) {
      invoice.delivery.publicKey = null;
      invoice.delivery.revision = randomUUID();
    }
    return { id: invoice.id, voidedAt: invoice.voidedAt };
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
