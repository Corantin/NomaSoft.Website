'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export type ProjectInvoice = {
  id: string;
  projectId: string;
  number: string;
  issuedOn: string;
  totalCents: number;
  currency: string;
  balanceCents: number;
  deliveryRevision: string;
  paymentStatus: 'unpaid' | 'partial' | 'settled' | 'void';
  voidedAt?: string | null;
};

export function useProjectInvoices(
  projectId: string,
  paymentCount: number,
  paymentForm: string,
) {
  const [invoices, setInvoices] = useState<ProjectInvoice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    fetch('/api/crm/billing/project-invoices?project=' + encodeURIComponent(projectId), {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error('Unable to load invoices');
        return response.json();
      })
      .then((data: { invoices: ProjectInvoice[] }) => {
        if (controller.signal.aborted) return;
        setInvoices(data.invoices);
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(true);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [projectId, paymentCount, paymentForm]);

  return {
    invoices: invoices.filter((invoice) => invoice.projectId === projectId),
    loading,
    error,
  };
}

export default function ProjectInvoices({
  invoices,
  loading,
  error,
}: ReturnType<typeof useProjectInvoices>) {
  const active = invoices.filter((invoice) => !invoice.voidedAt);
  const archived = invoices.filter((invoice) => !!invoice.voidedAt);
  const renderInvoices = (items: ProjectInvoice[]) => (
    <ul>
      {items.map((invoice) => (
        <li key={invoice.id}>
          <Link href={`/crm/billing/invoices/${invoice.id}`}>{invoice.number}</Link>
          {' · '}
          {invoice.issuedOn}
          {' · '}
          {new Intl.NumberFormat('en-CA', {
            style: 'currency',
            currency: invoice.currency,
          }).format(invoice.totalCents / 100)}
          {invoice.paymentStatus === 'settled' && (
            <small className="crm-invoice-paid-tag">Paid</small>
          )}
          {!invoice.voidedAt && (
            <>
              {' '}
              {' · '}
              <Link href={`/crm/billing/invoices/${invoice.id}/edit`}>Edit</Link>
            </>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <section aria-label="Project invoices">
      <h3>Invoices</h3>
      {loading ? (
        <p>Loading invoices…</p>
      ) : error ? (
        <p>Unable to load invoices.</p>
      ) : (
        <>
          {active.length ? (
            renderInvoices(active)
          ) : (
            <p>No invoices issued for this project.</p>
          )}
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
