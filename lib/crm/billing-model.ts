import { z } from 'zod/v4';
import type { Engagement, Payment } from './model';

export function supportsInvoice(model: Engagement['model']) {
  return model === 'Hourly' || model === 'Fixed installments';
}

export const issuerIds = ['kevin', 'corantin', 'nomasoft-inc'] as const;
export const issuerId = z.enum(issuerIds);
export type IssuerId = z.infer<typeof issuerId>;
export const issuerLabels: Record<IssuerId, string> = {
  kevin: 'Kevin',
  corantin: 'Corantin',
  'nomasoft-inc': 'NomaSoft Inc.',
};

const date = z.iso.date();
const registration = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['pending', 'not-registered']) }),
  z.object({
    status: z.literal('registered'),
    number: z
      .string()
      .trim()
      .min(1)
      .max(30)
      .regex(/^[a-zA-Z0-9 -]+$/),
    effectiveOn: date,
  }),
]);

export const issuerProfile = z.object({
  legalName: z.string().trim().max(180),
  address: z.string().trim().max(400),
  billingEmail: z.union([z.literal(''), z.email().max(254)]),
  neq: z.union([z.literal(''), z.string().regex(/^\d{10}$/)]),
  incorporatedOn: z.union([z.literal(''), date]),
  gst: registration,
  qst: registration,
  currency: z.literal('CAD'),
  prefix: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{1,20}$/),
  paymentDays: z.number().int().min(0).max(365),
  paymentInstructions: z.string().trim().max(600),
  paymentInstructionsEn: z.string().trim().max(600).optional(),
});
export type IssuerProfile = z.infer<typeof issuerProfile>;

export function defaultIssuer(id: IssuerId): IssuerProfile {
  return {
    legalName: id === 'nomasoft-inc' ? issuerLabels[id] : '',
    address: '',
    billingEmail: '',
    neq: '',
    incorporatedOn: '',
    gst: { status: 'pending' },
    qst: { status: 'pending' },
    currency: 'CAD',
    prefix: { kevin: 'KM', corantin: 'CN', 'nomasoft-inc': 'NS' }[id],
    paymentDays: 30,
    paymentInstructions: '',
  };
}

export type IssuerSettings = {
  profile: IssuerProfile;
  revision: string;
  updatedAt: string | null;
};
export const saveIssuerInput = z.object({
  issuer: issuerId,
  revision: z.string().max(36),
  profile: issuerProfile,
});

export const taxTreatments = [
  'quebec-standard',
  'no-tax-collected',
  'zero-rated',
  'exempt',
] as const;
export const taxLabels: Record<(typeof taxTreatments)[number], string> = {
  'quebec-standard': 'Québec standard rate',
  'no-tax-collected': 'Supplier not registered',
  'zero-rated': 'Zero-rated supply',
  exempt: 'Exempt supply',
};

export const invoiceLanguages = ['fr', 'en'] as const;
export type InvoiceLanguage = (typeof invoiceLanguages)[number];

export function invoicePaymentInstructions(
  profile: IssuerProfile,
  language: InvoiceLanguage,
) {
  return language === 'en' && profile.paymentInstructionsEn
    ? profile.paymentInstructionsEn
    : profile.paymentInstructions;
}

export function invoiceIssueDate() {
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

export function invoiceIssuerProblem(
  issuer: IssuerId,
  profile: IssuerProfile,
  language: InvoiceLanguage,
  issuedOn: string,
) {
  if (
    !profile.legalName ||
    !profile.address ||
    !profile.billingEmail ||
    !invoicePaymentInstructions(profile, language)
  )
    return 'Complete the issuer’s legal details and payment instructions first.';
  if (
    issuer === 'nomasoft-inc' &&
    (!profile.neq || !profile.incorporatedOn || profile.incorporatedOn > issuedOn)
  )
    return 'Enter the corporation’s NEQ and effective incorporation date first.';
  if (
    [profile.gst, profile.qst].some(
      (tax) =>
        tax.status === 'pending' ||
        (tax.status === 'registered' && tax.effectiveOn > issuedOn),
    )
  )
    return 'Confirm the issuer’s tax registrations effective on the invoice date.';
}

export function invoiceTaxOptions(profile: IssuerProfile) {
  const registrations = [profile.gst, profile.qst];
  return taxTreatments.filter((tax) => {
    if (tax === 'quebec-standard')
      return registrations.every(({ status }) => status === 'registered');
    if (tax === 'no-tax-collected')
      return registrations.every(({ status }) => status === 'not-registered');
    return true;
  });
}

const sourceId = z.string().min(1).max(100);
export const invoiceCents = z.number().int().positive().max(10_000_000_000);
export const invoiceMinutes = z.number().int().positive().max(100_000);

export const maxInvoiceCustomLines = 50;

const pricedLine = z.object({
  description: z.string().trim().min(1).max(600),
  amountCents: invoiceCents,
});

export function developmentLineDescription(language: InvoiceLanguage) {
  return language === 'fr' ? 'Développement logiciel' : 'Software development';
}

export const previewInvoiceInput = z.object({
  language: z.enum(invoiceLanguages).default('fr'),
  issuer: issuerId,
  issuerRevision: z.uuid(),
  project: z.uuid(),
  customerName: z.string().trim().min(1).max(180),
  recipientEmail: z.union([z.literal(''), z.email().trim().max(254)]).default(''),
  customerAddress: z.string().trim().max(400).default(''),
  servicePeriod: z.string().trim().max(180).default(''),
  taxTreatment: z.enum(taxTreatments),
  sources: z.array(sourceId).max(300),
  overrides: z
    .array(z.object({ sourceId, minutes: invoiceMinutes }))
    .max(300)
    .optional(),
  customLines: z.array(pricedLine).max(maxInvoiceCustomLines).optional(),
  advance: pricedLine.optional(),
});

const previewRevision = z.string().regex(/^[a-f0-9]{64}$/);
export const saveInvoiceDraftInput = previewInvoiceInput.extend({
  draftId: previewRevision.optional(),
  draftRevision: previewRevision.optional(),
});

export const issueInvoiceInput = previewInvoiceInput.extend({
  requestId: z.uuid(),
  draftId: previewRevision.optional(),
  expectedSubtotalCents: z.number().int().positive(),
  previewRevision: previewRevision.optional(),
});
export const confirmedInvoiceInput = issueInvoiceInput.extend({
  previewRevision,
  confirmed: z.literal(true),
});
export const publishInvoiceInput = z.object({
  draftId: previewRevision,
  previewRevision,
  requestId: z.uuid(),
  confirmed: z.literal(true),
  confirmedRecipient: z.email().trim().max(254).optional(),
});
export type IssueInvoiceInput = z.infer<typeof issueInvoiceInput>;

export type InvoiceLine = {
  description: string;
  amountCents: number;
  sourceId?: string;
  sourceMinutes?: number;
  loggedMinutes?: number;
  hourSources?: { id: string; loggedMinutes: number; availableMinutes: number }[];
  minutes?: number;
  rateCents?: number;
  kind?: 'advance';
};

const creditInput = z.object({
  invoiceId: z.uuid(),
  revision: z.union([z.literal(''), z.uuid()]),
  amountCents: invoiceCents,
  requestId: z.uuid(),
  confirmed: z.literal(true),
});
export const applyAdvanceInput = creditInput.extend({ advanceId: z.uuid() });
export const refundAdvanceInput = creditInput.extend({
  reference: z.string().trim().min(1).max(300),
});

type CreditEvent = {
  requestId: string;
  amountCents: number;
  at: string;
  actor: string;
};

export type AdvanceApplication = CreditEvent & { advanceId: string };
export type AdvanceRefund = CreditEvent & { reference: string };

export type Invoice = {
  id: string;
  number: string;
  issuedOn: string;
  dueOn: string;
  profile: IssuerProfile;
  lines: InvoiceLine[];
  subtotalCents: number;
  gstCents: number;
  qstCents: number;
  totalCents: number;
  issuedBy?: string;
  customerId?: string;
  advanceCents?: number;
  advanceApplications?: AdvanceApplication[];
  advanceRefunds?: AdvanceRefund[];
  payments?: (Payment & { actor: string; recordedAt: string })[];
  deletedPayments?: { payment: Payment; deletedAt: string; deletedBy: string }[];
  balanceHistory?: { at: string; actor: string; balanceCents: number }[];
  delivery?: InvoiceDelivery;
  publication?: { recipient: string | null; deliveryRevision: string };
  documentRevision?: string;
  edits?: {
    at: string;
    actor?: string;
    details: z.infer<typeof invoiceDocumentFields>;
  }[];
  voidedAt?: string;
  voidedBy?: string;
  emailReceipts?: InvoiceEmailReceipt[];
  input: Omit<IssueInvoiceInput, 'language' | 'recipientEmail'> & {
    language?: InvoiceLanguage;
    recipientEmail?: string;
  };
};

export type InvoiceDraft = Pick<
  Invoice,
  | 'profile'
  | 'lines'
  | 'issuedOn'
  | 'dueOn'
  | 'subtotalCents'
  | 'gstCents'
  | 'qstCents'
  | 'totalCents'
> & {
  input: z.infer<typeof previewInvoiceInput>;
};

export type SavedInvoiceDraft = InvoiceDraft & {
  draftId: string;
  previewRevision: string;
  previewPath: string;
  draftPath: string;
  updatedAt: string;
  previewExpiresAt?: string;
};

export function invoiceCreditCents(invoice: Invoice) {
  return (invoice.advanceApplications ?? []).reduce(
    (sum, item) => sum + item.amountCents,
    0,
  );
}

export function invoiceCollectibleCents(invoice: Invoice) {
  return invoice.totalCents - invoiceCreditCents(invoice);
}

export function invoiceBalanceCents(invoice: Invoice) {
  return invoice.delivery?.balanceCents ?? invoiceCollectibleCents(invoice);
}

export function cadInputToCents(value: string) {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value.trim())) return NaN;
  const [dollars, cents = ''] = value.trim().split('.');
  return Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
}

export function invoiceAmounts(
  subtotalCents: number,
  treatment: IssueInvoiceInput['taxTreatment'],
) {
  const gstCents =
    treatment === 'quebec-standard' ? Math.round((subtotalCents * 5) / 100) : 0;
  const qstCents =
    treatment === 'quebec-standard' ? Math.round((subtotalCents * 9975) / 100000) : 0;
  return {
    subtotalCents,
    gstCents,
    qstCents,
    totalCents: subtotalCents + gstCents + qstCents,
  };
}

export const interacPaymentUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    const host = url.hostname;
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (host === 'etransfer.interac.ca' || host.endsWith('.vopay.com')) &&
      (url.pathname !== '/' || Boolean(url.search))
    );
  }, 'Use an HTTPS payment-request link from Interac or VoPay.');

export const invoiceDeliveryInput = z.object({
  invoiceId: z.uuid(),
  revision: z.union([z.literal(''), z.uuid()]),
  balanceCents: z.number().int().nonnegative(),
  interacUrl: z.union([z.literal(''), interacPaymentUrl]),
  enabled: z.boolean(),
});

export const invoiceEmailInput = z.object({
  invoiceId: z.uuid(),
  revision: z.uuid(),
  recipient: z.email().max(254),
  requestId: z.uuid(),
});

export const confirmedInvoiceEmailInput = invoiceEmailInput.extend({
  confirmedRecipient: z.email().max(254),
});

export type InvoiceDelivery = {
  revision: string;
  publicKey: string | null;
  balanceCents: number;
  interacUrl: string;
};

export const invoiceDocumentFields = z.object({
  language: z.enum(invoiceLanguages),
  customerName: z.string().trim().min(1).max(180),
  customerAddress: z.string().trim().max(400),
  servicePeriod: z.string().trim().max(180),
  paymentInstructions: z.string().trim().min(1).max(600),
  lineDescriptions: z
    .array(z.string().trim().min(1).max(600))
    .min(1)
    .max(301 + maxInvoiceCustomLines),
});

export const invoiceDocumentRevision = z.object({
  invoiceId: z.uuid(),
  revision: z.union([z.literal(''), z.uuid()]),
});

export const editInvoiceInput = invoiceDocumentRevision.extend({
  details: invoiceDocumentFields,
});

export type InvoiceEmailReceipt = {
  id: string;
  recipient: string;
  requestId: string;
  deliveryRevision: string;
  acceptedAt: string;
};

export function invoiceDetails(
  invoice: Invoice | InvoiceDraft,
): z.infer<typeof invoiceDocumentFields> {
  const lastEdit = 'number' in invoice ? invoice.edits?.at(-1) : undefined;
  if (lastEdit) return lastEdit.details;
  const language = invoice.input.language ?? 'fr';
  return {
    language,
    customerName: invoice.input.customerName,
    customerAddress: invoice.input.customerAddress ?? '',
    servicePeriod: invoice.input.servicePeriod ?? '',
    paymentInstructions: invoicePaymentInstructions(invoice.profile, language),
    lineDescriptions: invoice.lines.map((line) => line.description),
  };
}
