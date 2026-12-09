import Link from 'next/link';
import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { invoiceDraftBuilderPath } from '@/lib/crm/invoice-draft-link';
import { getBillingOverview, getOpenInvoiceDraft } from '@/lib/crm/billing-store';
import InvoiceForm from './invoice-form';
import InvoiceRowActions from './invoice-row-actions';

export default async function BillingPage({
  searchParams,
}: {
  searchParams: { project?: string | string[]; draft?: string | string[] };
}) {
  const actor = await billingSession();
  if (!actor) notFound();
  const draftId = typeof searchParams.draft === 'string' ? searchParams.draft : undefined;
  const [{ projects, drafts, invoices }, draft] = await Promise.all([
    getBillingOverview(actor),
    draftId ? getOpenInvoiceDraft(actor, draftId) : null,
  ]);
  if (draftId && !draft) notFound();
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
        key={draft?.draftId ?? initialProject}
        projects={projects}
        initialProject={initialProject}
        initialDraft={draft ?? undefined}
      />
      <InvoiceDrafts drafts={drafts} />
      <InvoiceHistory invoices={issued} />
      {archived.length > 0 && <InvoiceHistory invoices={archived} archived />}
    </>
  );
}

const draftDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  month: 'short',
  day: 'numeric',
});

function InvoiceDrafts({
  drafts,
}: {
  drafts: Awaited<ReturnType<typeof getBillingOverview>>['drafts'];
}) {
  return (
    <section className="crm-billing-history" aria-labelledby="draft-invoices">
      <h2 id="draft-invoices">Draft invoices</h2>
      {drafts.length === 0 && <p>No open drafts.</p>}
      {drafts.map((draft) => (
        <a
          key={draft.id}
          href={invoiceDraftBuilderPath(draft.id)}
          className="crm-billing-history-row"
        >
          <strong>
            {draft.customerName} <small className="crm-invoice-draft-tag">Draft</small>
          </strong>
          <span>{draft.issuerName}</span>
          <time dateTime={draft.updatedAt}>
            {draft.updatedAt ? draftDate.format(new Date(draft.updatedAt)) : ''}
          </time>
          <span>
            {new Intl.NumberFormat('en-CA', {
              style: 'currency',
              currency: draft.currency,
            }).format(draft.totalCents / 100)}{' '}
            {draft.currency}
          </span>
        </a>
      ))}
    </section>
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
