import Link from 'next/link';
import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { getBillingOverview } from '@/lib/crm/billing-store';
import InvoiceForm from './invoice-form';

export default async function BillingPage({
  searchParams,
}: {
  searchParams: { project?: string | string[] };
}) {
  const actor = await billingSession();
  if (!actor) notFound();
  const { projects, invoices } = await getBillingOverview(actor);
  const initialProject = projects.find(({ id }) => id === searchParams.project)?.id ?? '';
  return (
    <>
      <div className="crm-title">
        <h1>Invoices</h1>
        <Link href={{ pathname: '/crm/billing/settings' }}>Configure issuers</Link>
      </div>
      <InvoiceForm
        key={initialProject}
        projects={projects}
        initialProject={initialProject}
      />
      <section className="crm-billing-history" aria-labelledby="invoice-history">
        <h2 id="invoice-history">Issued invoices</h2>
        {invoices.length === 0 && <p>No invoices issued yet.</p>}
        {invoices.map((invoice) => (
          <Link
            href={{ pathname: `/crm/billing/invoices/${invoice.id}` }}
            className="crm-billing-history-row"
            key={invoice.id}
          >
            <strong>{invoice.number}</strong>
            <span>{invoice.customerName}</span>
            <span>{invoice.issuedOn}</span>
            <span>
              {new Intl.NumberFormat('en-CA', {
                style: 'currency',
                currency: invoice.currency,
              }).format(invoice.totalCents / 100)}{' '}
              {invoice.currency}
            </span>
          </Link>
        ))}
      </section>
    </>
  );
}
