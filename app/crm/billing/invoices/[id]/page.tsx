import Link from 'next/link';
import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { getInvoiceWithAdvances, invoiceDeliveryView } from '@/lib/crm/billing-store';
import InvoiceDocument from './document';
import DeliveryForm from './delivery-form';
import AdvanceForm from './advance-form';

export default async function InvoicePage({ params }: { params: { id: string } }) {
  const actor = await billingSession();
  if (!actor) notFound();
  const data = await getInvoiceWithAdvances(actor, params.id);
  if (!data) notFound();
  const { invoice, advance, available } = data;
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
            key={'delivery-' + delivery.revision}
            invoiceId={invoice.id}
            initial={delivery}
            initialRecipient={invoice.input.recipientEmail ?? ''}
          />
          {(advance || available.length > 0) && (
            <AdvanceForm
              key={'advance-' + delivery.revision}
              invoiceId={invoice.id}
              revision={delivery.revision}
              balanceCents={delivery.balanceCents}
              advance={advance}
              available={available}
            />
          )}
        </>
      )}
      <InvoiceDocument invoice={invoice} />
    </>
  );
}
