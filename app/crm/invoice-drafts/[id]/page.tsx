import { notFound, redirect } from 'next/navigation';
import { hasSession } from '@/lib/crm/auth';
import { billingSession } from '@/lib/crm/billing-session';
import { getOpenInvoiceDraft } from '@/lib/crm/billing-store';
import { invoiceDraftBuilderPath, invoiceDraftLogin } from '@/lib/crm/invoice-draft-link';
import BillingShell from '../../billing/shell';
import InvoiceDocument from '../../billing/invoices/[id]/document';

export const metadata = {
  title: 'Invoice draft',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export const dynamic = 'force-dynamic';

export default async function InvoiceDraftPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: { edit?: string | string[] };
}) {
  const edit = searchParams?.edit === '1';
  const continuation = invoiceDraftLogin(params.id, edit);
  if (!continuation) notFound();
  const actor = await billingSession();
  if (!actor) {
    if (await hasSession()) notFound();
    redirect('/crm/login' + continuation.query);
  }
  const draft = await getOpenInvoiceDraft(actor, params.id);
  if (!draft) notFound();
  if (edit) redirect(invoiceDraftBuilderPath(params.id));
  return (
    <BillingShell>
      <a className="crm-secondary crm-invoice-print" href={draft.draftPath}>
        {draft.input.language === 'fr' ? 'Modifier le brouillon' : 'Edit draft'}
      </a>
      <InvoiceDocument invoice={draft} />
    </BillingShell>
  );
}
