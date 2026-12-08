import { notFound, redirect } from 'next/navigation';
import { hasSession } from '@/lib/crm/auth';
import { billingSession } from '@/lib/crm/billing-session';
import { getInvoiceDraft } from '@/lib/crm/billing-store';
import { invoiceDraftLogin } from '@/lib/crm/invoice-draft-link';
import BillingShell from '../../billing/shell';
import InvoiceDocument from '../../billing/invoices/[id]/document';

export const metadata = {
  title: 'Invoice draft',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export const dynamic = 'force-dynamic';

export default async function InvoiceDraftPage({ params }: { params: { id: string } }) {
  const continuation = invoiceDraftLogin(params.id);
  if (!continuation) notFound();
  const actor = await billingSession();
  if (!actor) {
    if (await hasSession()) notFound();
    redirect('/crm/login' + continuation.query);
  }
  const draft = await getInvoiceDraft(actor, params.id);
  if (!draft) notFound();
  return (
    <BillingShell>
      <InvoiceDocument invoice={draft} />
    </BillingShell>
  );
}
