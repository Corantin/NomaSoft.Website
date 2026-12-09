'use client';

import { useState, type FormEvent } from 'react';
import { cadInputToCents } from '@/lib/crm/billing-model';
import type { Payment } from '@/lib/crm/model';
import type { ProjectInvoice } from './project-invoices';

export default function ProjectPaymentForm({
  id,
  projectId,
  invoices,
  billingAccess,
  loading,
  busy,
  coversProjectTime,
  cancel,
  save,
}: {
  id: string;
  projectId: string;
  invoices: ProjectInvoice[];
  billingAccess: boolean;
  loading: boolean;
  busy: boolean;
  coversProjectTime: boolean;
  cancel: () => void;
  save: (payment: Payment) => Promise<void>;
}) {
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const options = invoices.filter(
    (invoice) => !invoice.voidedAt && invoice.balanceCents > 0,
  );
  const selected = options.find((invoice) => invoice.id === invoiceId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (invoiceId && (loading || !selected))) return;
    const form = new FormData(event.currentTarget);
    const cents = cadInputToCents(amount.startsWith('.') ? '0' + amount : amount);
    if (!Number.isSafeInteger(cents) || cents <= 0) return;
    await save({
      id,
      engagementId: projectId,
      date: String(form.get('date') ?? ''),
      cents,
      reference: String(form.get('reference') ?? ''),
      ...(selected
        ? { invoiceId: selected.id, invoiceRevision: selected.deliveryRevision }
        : {}),
    });
  }

  return (
    <form onSubmit={submit}>
      {billingAccess && (loading || options.length > 0) && (
        <label className="crm-field">
          <span>
            Invoice <small>Optional</small>
          </span>
          <select
            value={invoiceId}
            disabled={busy || loading}
            onChange={(event) => {
              const id = event.target.value;
              setInvoiceId(id);
              const invoice = options.find((option) => option.id === id);
              if (invoice) setAmount((invoice.balanceCents / 100).toFixed(2));
            }}
          >
            <option value="">{loading ? 'Loading invoices…' : 'No invoice'}</option>
            {options.map((invoice) => (
              <option key={invoice.id} value={invoice.id}>
                {invoice.number} ·{' '}
                {new Intl.NumberFormat('en-CA', {
                  style: 'currency',
                  currency: invoice.currency,
                }).format(invoice.balanceCents / 100)}{' '}
                due
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="crm-pair">
        <label className="crm-field">
          <span>Amount (CAD)</span>
          <input
            required
            name="amount"
            type="number"
            inputMode="decimal"
            min=".01"
            max={selected ? selected.balanceCents / 100 : 100000000}
            step=".01"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="crm-field">
          <span>Payment date</span>
          <input required name="date" type="date" />
        </label>
      </div>
      <label className="crm-field">
        <span>Payment reference</span>
        <input name="reference" />
      </label>
      {selected ? (
        <p>
          A full payment marks {selected.number} as paid. A partial payment reduces its
          balance.
        </p>
      ) : (
        coversProjectTime && (
          <p>
            Saving a payment without an invoice marks the time already logged on this
            project as paid.
          </p>
        )
      )}
      <div className="crm-project-actions mt-4 whitespace-nowrap">
        <button
          className="crm-primary"
          type="submit"
          disabled={busy || Boolean(invoiceId && (loading || !selected))}
        >
          Save payment
        </button>
        <button className="crm-secondary" type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
