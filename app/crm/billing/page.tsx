import Link from 'next/link';
import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { getBillingOverview } from '@/lib/crm/billing-store';
import InvoiceForm from './invoice-form';
import InvoiceRowActions from './invoice-row-actions';

export default async function BillingPage({
  searchParams,
}: {
  searchParams: { project?: string | string[] };
}) {
  const actor = await billingSession();
  if (!actor) notFound();
  const { projects, invoices } = await getBillingOverview(actor);
  const issued = invoices.filter(({ voidedAt }) => !voidedAt);
  const archived = invoices.filter(({ voidedAt }) => !!voidedAt);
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
      <InvoiceHistory invoices={issued} />
      {archived.length > 0 && <InvoiceHistory invoices={archived} archived />}
    </>
  );
}

function InvoiceHistory({
  invoices,
  archived = false,
}: {
  invoices: Awaited<ReturnType<typeof getBillingOverview>>['invoices'];
  archived?: boolean;
}) {
  const headingId = archived ? 'archived-invoices' : 'issued-invoices';
  return (
    <section className="crm-billing-history" aria-labelledby={headingId}>
      <h2 id={headingId}>{archived ? 'Archived invoices' : 'Issued invoices'}</h2>
      {invoices.length === 0 && <p>No active invoices.</p>}
      {invoices.map((invoice) => (
        <div key={invoice.id} className="crm-invoice-history-entry">
          <Link
            href={{ pathname: `/crm/billing/invoices/${invoice.id}` }}
            className="crm-billing-history-row"
          >
            <strong>
              {invoice.number}
              {invoice.voidedAt && <small className="crm-invoice-void">Void</small>}
            </strong>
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
          {!invoice.voidedAt && (
            <InvoiceRowActions
              invoiceId={invoice.id}
              number={invoice.number}
              revision={invoice.documentRevision}
            />
          )}
        </div>
      ))}
    </section>
  );
}
