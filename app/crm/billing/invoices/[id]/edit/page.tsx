import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { invoiceDetails, invoicePaymentInstructions } from '@/lib/crm/billing-model';
import { getInvoice, getIssuerSettings } from '@/lib/crm/billing-store';
import InvoiceEditForm from './form';

export default async function EditInvoicePage({ params }: { params: { id: string } }) {
  const actor = await billingSession();
  if (!actor) notFound();
  const invoice = await getInvoice(actor, params.id);
  if (!invoice || invoice.voidedAt) notFound();
  const { profile } = await getIssuerSettings(actor, invoice.input.issuer);
  return (
    <>
      <div className="crm-title">
        <h1>Edit {invoice.number}</h1>
      </div>
      <InvoiceEditForm
        invoiceId={invoice.id}
        revision={invoice.documentRevision ?? ''}
        details={invoiceDetails(invoice)}
        instructions={{
          fr: invoicePaymentInstructions(profile, 'fr'),
          en: invoicePaymentInstructions(profile, 'en'),
        }}
      />
    </>
  );
}
