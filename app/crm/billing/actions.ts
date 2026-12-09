'use server';

import { revalidatePath } from 'next/cache';
import { ZodError, z } from 'zod/v4';
import { billingSession } from '@/lib/crm/billing-session';
import { issuerId, type IssuerId } from '@/lib/crm/billing-model';
import {
  BillingError,
  applyAdvance,
  previewInvoice,
  refundAdvance,
  editInvoice,
  voidInvoice,
  getInvoiceSources,
  getIssuerSettings,
  issueInvoice,
  saveIssuerSettings,
  saveInvoiceDelivery,
} from '@/lib/crm/billing-store';
import { sendInvoiceEmail } from '@/lib/crm/invoice-email';

async function run<T>(operation: (actor: string | null) => Promise<T>) {
  try {
    return { data: await operation(await billingSession()), error: null };
  } catch (error) {
    if (error instanceof BillingError) return { data: null, error: error.message };
    if (error instanceof ZodError) {
      const path = error.issues[0]?.path.join('.');
      return {
        data: null,
        error: path ? 'Check the value for ' + path + '.' : 'Check the billing fields.',
      };
    }
    return { data: null, error: 'Billing could not be reached. Try again.' };
  }
}

export async function loadIssuer(id: IssuerId) {
  return run((actor) => getIssuerSettings(actor, issuerId.parse(id)));
}

export async function saveIssuer(input: unknown) {
  return run((actor) => saveIssuerSettings(actor, input));
}

export async function loadSources(project: string) {
  return run((actor) => getInvoiceSources(actor, z.uuid().parse(project)));
}

export async function createInvoice(input: unknown) {
  return run(async (actor) => {
    const invoice = await issueInvoice(actor, input);
    revalidatePath('/crm/billing');
    return invoice;
  });
}

export async function saveDelivery(input: unknown) {
  return run((actor) => saveInvoiceDelivery(actor, input));
}

export async function emailInvoice(input: unknown) {
  return run((actor) => sendInvoiceEmail(actor, input));
}

export async function saveInvoiceEdits(input: unknown) {
  return run((actor) => editInvoice(actor, input));
}

export async function cancelInvoice(input: unknown) {
  return run((actor) => voidInvoice(actor, input));
}

export async function reviewInvoice(input: unknown) {
  return run(async (actor) => {
    const draft = await previewInvoice(actor, input);
    revalidatePath('/crm/billing');
    return draft;
  });
}

export async function applyInvoiceCredit(input: unknown) {
  return run((actor) => applyAdvance(actor, input));
}

export async function recordAdvanceRefund(input: unknown) {
  return run((actor) => refundAdvance(actor, input));
}
