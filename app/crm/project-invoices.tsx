'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

type ProjectInvoice = {
  id: string;
  projectId: string;
  number: string;
  issuedOn: string;
  totalCents: number;
  currency: string;
  voidedAt?: string | null;
};

export default function ProjectInvoices({ projectId }: { projectId: string }) {
  const [invoices, setInvoices] = useState<ProjectInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    fetch('/api/crm/billing/project-invoices', { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Unable to load invoices');
        return response.json();
      })
      .then((data: { invoices: ProjectInvoice[] }) => {
        setInvoices(data.invoices.filter((invoice) => invoice.projectId === projectId));
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(true);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [projectId]);

  const active = invoices.filter((invoice) => !invoice.voidedAt);
  const archived = invoices.filter((invoice) => !!invoice.voidedAt);
  const renderInvoices = (items: ProjectInvoice[]) => (
    <ul>
      {items.map((invoice) => (
        <li key={invoice.id}>
          <Link href={`/crm/billing/invoices/${invoice.id}`}>{invoice.number}</Link>
          {' · '}{invoice.issuedOn}{' · '}
          {new Intl.NumberFormat('en-CA', {
            style: 'currency',
            currency: invoice.currency,
          }).format(invoice.totalCents / 100)}
          {!invoice.voidedAt && (
            <> {' · '}<Link href={`/crm/billing/invoices/${invoice.id}/edit`}>Edit</Link></>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <section aria-label="Project invoices">
      <h3>Invoices</h3>
      {loading ? <p>Loading invoices…</p> : error ? <p>Unable to load invoices.</p> : (
        <>
          {active.length ? renderInvoices(active) : <p>No invoices issued for this project.</p>}
          {archived.length > 0 && (
            <>
              <h4>Archived invoices</h4>
              {renderInvoices(archived)}
            </>
          )}
        </>
      )}
    </section>
  );
}
