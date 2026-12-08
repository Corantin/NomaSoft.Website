'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { cadInputToCents } from '@/lib/crm/billing-model';
import type { getInvoiceWithAdvances } from '@/lib/crm/billing-store';
import { applyInvoiceCredit, recordAdvanceRefund } from '../../actions';

type CreditContext = NonNullable<Awaited<ReturnType<typeof getInvoiceWithAdvances>>>;

const money = (cents: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(
    cents / 100,
  );

export default function AdvanceForm({
  invoiceId,
  revision,
  balanceCents,
  advance,
  available,
}: Pick<CreditContext, 'advance' | 'available'> & {
  invoiceId: string;
  revision: string;
  balanceCents: number;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(available[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ key: string; id: string }>();
  const selected = available.find(({ id }) => id === selectedId);
  const limit =
    advance?.availableCents ?? Math.min(selected?.availableCents ?? 0, balanceCents);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const amountCents = cadInputToCents(String(fields.get('amount') ?? ''));
    const reference = String(fields.get('reference') ?? '').trim();
    if (!Number.isFinite(amountCents) || amountCents <= 0 || amountCents > limit) {
      setError('Enter a positive amount within the available credit.');
      return;
    }
    const key = JSON.stringify([amountCents, selectedId, reference]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const data = {
      invoiceId,
      revision,
      amountCents,
      requestId: request.current.id,
      confirmed: true,
    };
    setError('');
    setBusy(true);
    try {
      const result = advance
        ? await recordAdvanceRefund({ ...data, reference })
        : await applyInvoiceCredit({ ...data, advanceId: selectedId });
      if (result.data) {
        router.refresh();
        return;
      }
      setError(result.error);
    } catch {
      setError('The update could not be confirmed. Retry with the same details.');
    }
    setBusy(false);
  }

  return (
    <section className="crm-billing-delivery" aria-labelledby="credit-title">
      <h2 id="credit-title">Advance credit</h2>
      {advance && (
        <dl className="crm-invoice-review-details">
          <div>
            <dt>Advance including tax</dt>
            <dd>{money(advance.advanceCents)}</dd>
          </div>
          <div>
            <dt>Available</dt>
            <dd>{money(advance.availableCents)}</dd>
          </div>
          <div>
            <dt>Applied</dt>
            <dd>{money(advance.appliedCents)}</dd>
          </div>
          <div>
            <dt>Refunded</dt>
            <dd>{money(advance.refundedCents)}</dd>
          </div>
        </dl>
      )}
      {advance && !advance.funded && (
        <p>
          Record a zero remaining balance after receiving full payment to make this credit
          available.
        </p>
      )}
      {limit > 0 && (
        <form className="crm-delivery-card" onSubmit={submit}>
          {!advance && (
            <label className="crm-field">
              <span>Paid advance invoice</span>
              <select
                value={selectedId}
                disabled={busy}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                {available.map(({ id, number, availableCents }) => (
                  <option key={id} value={id}>
                    {number} · {money(availableCents)} available
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="crm-field">
            <span>Amount (CAD)</span>
            <input
              name="amount"
              type="number"
              inputMode="decimal"
              min="0.01"
              max={limit / 100}
              step="0.01"
              required
              disabled={busy}
            />
          </label>
          {advance && (
            <label className="crm-field">
              <span>Completed refund reference</span>
              <input name="reference" required maxLength={300} disabled={busy} />
            </label>
          )}
          {!advance && (
            <p className="crm-delivery-help">
              Applying credit clears any existing checkout link for this balance.
            </p>
          )}
          <div className="crm-billing-actions">
            <button className="crm-primary" disabled={busy}>
              {busy ? 'Saving…' : advance ? 'Record completed refund' : 'Apply credit'}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </section>
  );
}
