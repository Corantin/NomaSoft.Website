import Link from 'next/link';
import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { getInvoice, invoiceDeliveryView } from '@/lib/crm/billing-store';
import InvoiceDocument from './document';
import DeliveryForm from './delivery-form';

export default async function InvoicePage({ params }: { params: { id: string } }) {
  const actor = await billingSession();
  if (!actor) notFound();
  const invoice = await getInvoice(actor, params.id);
  if (!invoice) notFound();
  const delivery = invoiceDeliveryView(invoice);
  return (
    <>
      {!invoice.voidedAt && (
        <>
          <Link
            className="crm-link"
            href={{ pathname: `/crm/billing/invoices/${invoice.id}/edit` }}
          >
            Edit invoice
          </Link>
          <DeliveryForm
            invoiceId={invoice.id}
            initial={delivery}
            initialRecipient={invoice.input.recipientEmail ?? ''}
          />
        </>
      )}
      <InvoiceDocument invoice={invoice} />
    </>
  );
}
