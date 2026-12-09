import 'server-only';
import { redisCommand } from './redis';
import type { Invoice, IssuerId, IssuerSettings } from './billing-model';

export type BillingRecords = {
  issuers: Partial<Record<IssuerId, IssuerSettings>>;
  invoices: Invoice[];
};

export const billingRecordsKey =
  'nomasoft:crm:billing:' + (process.env.VERCEL_ENV || process.env.NODE_ENV);

export async function readBilling() {
  const raw: string | null = await redisCommand(['GET', billingRecordsKey]);
  const records: BillingRecords = raw ? JSON.parse(raw) : { issuers: {}, invoices: [] };
  return { raw: raw ?? '', records };
}

export async function readInvoicePayments() {
  const { records } = await readBilling();
  return records.invoices.flatMap(({ payments }) =>
    (payments ?? []).map(({ actor, recordedAt, invoiceRevision, ...entry }) => entry),
  );
}
