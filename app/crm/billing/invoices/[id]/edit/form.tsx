'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { saveInvoiceEdits } from '../../../actions';
import type { InvoiceLanguage } from '@/lib/crm/billing-model';

type Details = {
  language: InvoiceLanguage;
  customerName: string;
  customerAddress: string;
  servicePeriod: string;
  paymentInstructions: string;
  lineDescriptions: string[];
};

export default function InvoiceEditForm({
  invoiceId,
  revision,
  details,
  instructions,
}: {
  invoiceId: string;
  revision: string;
  details: Details;
  instructions: Record<InvoiceLanguage, string>;
}) {
  const [language, setLanguage] = useState(details.language);
  const [paymentInstructions, setPaymentInstructions] = useState(
    details.paymentInstructions,
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await saveInvoiceEdits({
        invoiceId,
        revision,
        details: {
          language,
          customerName: values.get('customerName'),
          customerAddress: values.get('customerAddress'),
          servicePeriod: values.get('servicePeriod'),
          paymentInstructions,
          lineDescriptions: values.getAll('lineDescription'),
        },
      });
      if (result.data) window.location.assign(`/crm/billing/invoices/${invoiceId}`);
      else setError(result.error);
    } catch {
      setError('Could not save the invoice changes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="crm-billing-form" onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>Invoice details</legend>
        <div className="crm-pair">
          <label className="crm-field">
            <span>Invoice language</span>
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value as InvoiceLanguage)}
            >
              <option value="fr">Français</option>
              <option value="en">English</option>
            </select>
          </label>
          <label className="crm-field">
            <span>Client legal name</span>
            <input
              name="customerName"
              defaultValue={details.customerName}
              required
              maxLength={180}
            />
          </label>
        </div>
        <label className="crm-field">
          <span>Client billing address (optional)</span>
          <textarea
            name="customerAddress"
            maxLength={400}
            defaultValue={details.customerAddress}
          />
        </label>
        <label className="crm-field">
          <span>Service period or milestone (optional)</span>
          <input
            name="servicePeriod"
            maxLength={180}
            defaultValue={details.servicePeriod}
          />
        </label>
        {details.lineDescriptions.map((description, index) => (
          <label className="crm-field" key={index}>
            <span>Line {index + 1} description</span>
            <input
              name="lineDescription"
              required
              maxLength={600}
              defaultValue={description}
            />
          </label>
        ))}
        <label className="crm-field">
          <span>Payment instructions</span>
          <textarea
            required
            maxLength={600}
            value={paymentInstructions}
            onChange={(event) => setPaymentInstructions(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="crm-secondary"
          onClick={() => setPaymentInstructions(instructions[language])}
        >
          Use current issuer instructions
        </button>
      </fieldset>
      <div className="crm-billing-actions crm-invoice-actions">
        <Link
          className="crm-secondary"
          href={{ pathname: `/crm/billing/invoices/${invoiceId}` }}
        >
          Cancel
        </Link>
        <button className="crm-primary" disabled={busy} aria-busy={busy}>
          {busy ? 'Saving…' : 'Save invoice details'}
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    </form>
  );
}
