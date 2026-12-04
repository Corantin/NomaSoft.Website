'use client';

import { useState, type FormEvent } from 'react';
import type { InvoiceEmailReceipt } from '@/lib/crm/billing-model';
import { emailInvoice, saveDelivery } from '../../actions';

type Delivery = {
  revision: string;
  customerUrl: string | null;
  balanceCents: number | null;
  interacUrl: string;
  emailReceipts: InvoiceEmailReceipt[];
};

const sentAt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

export default function DeliveryForm({
  invoiceId,
  initial,
}: {
  invoiceId: string;
  initial: Delivery;
}) {
  const [saved, setSaved] = useState(initial);
  const [balance, setBalance] = useState(
    initial.balanceCents === null ? '' : (initial.balanceCents / 100).toFixed(2),
  );
  const [interacUrl, setInteracUrl] = useState(initial.interacUrl);
  const [lastEmail, setLastEmail] = useState(() =>
    initial.emailReceipts.reduce<
      Pick<InvoiceEmailReceipt, 'recipient' | 'acceptedAt'> | undefined
    >(
      (latest, receipt) =>
        !latest || latest.acceptedAt < receipt.acceptedAt ? receipt : latest,
      undefined,
    ),
  );
  const [recipient, setRecipient] = useState(lastEmail?.recipient ?? '');
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error: boolean }>();
  const balanceCents = Math.round(Number(balance) * 100);
  const dirty =
    balance === '' ||
    balanceCents !== saved.balanceCents ||
    interacUrl.trim() !== saved.interacUrl;

  async function update(enabled: boolean) {
    if (busy) return;
    setNotice(undefined);
    setBusy(true);
    try {
      const result = await saveDelivery({
        invoiceId,
        revision: saved.revision,
        enabled,
        balanceCents: enabled ? balanceCents : saved.balanceCents,
        interacUrl: enabled ? interacUrl.trim() : '',
      });
      if (result.data) {
        setSaved(result.data);
        setInteracUrl(result.data.interacUrl);
        setBalance(
          result.data.balanceCents === null
            ? ''
            : (result.data.balanceCents / 100).toFixed(2),
        );
        setRequestId('');
        setNotice({
          message: enabled ? 'Customer link saved.' : 'Customer link disabled.',
          error: false,
        });
      } else setNotice({ message: result.error, error: true });
    } catch {
      setNotice({
        message: 'The customer link could not be saved. Try again.',
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || dirty || !saved.customerUrl) return;
    const id = requestId || crypto.randomUUID();
    setRequestId(id);
    setNotice(undefined);
    setBusy(true);
    try {
      const result = await emailInvoice({
        invoiceId,
        revision: saved.revision,
        recipient: recipient.trim(),
        requestId: id,
      });
      if (result.data) {
        setRequestId('');
        const email = result.data;
        setLastEmail((latest) =>
          !latest || latest.acceptedAt < email.acceptedAt ? email : latest,
        );
        setNotice({
          message:
            'Invoice email accepted for delivery to ' + result.data.recipient + '.',
          error: false,
        });
      } else setNotice({ message: result.error, error: true });
    } catch {
      setNotice({
        message: 'Email delivery could not be confirmed. Retry the same send.',
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="crm-billing-delivery" aria-labelledby="delivery-title">
      <h2 id="delivery-title">Customer link and email</h2>
      <p>
        {lastEmail ? (
          <>
            Last email sent to <strong>{lastEmail.recipient}</strong> on{' '}
            <time dateTime={lastEmail.acceptedAt}>
              {sentAt.format(new Date(lastEmail.acceptedAt))}
            </time>
          </>
        ) : (
          'No invoice email recorded in the CRM.'
        )}
      </p>
      <form
        className="crm-billing-form"
        onSubmit={(event) => {
          event.preventDefault();
          void update(true);
        }}
      >
        <fieldset disabled={busy}>
          <legend>Payment page</legend>
          <label className="crm-field">
            <span>Remaining balance (CAD)</span>
            <input
              type="number"
              min="0"
              step=".01"
              required
              value={balance}
              onChange={(event) => setBalance(event.target.value)}
            />
          </label>
          <label className="crm-field">
            <span>Interac payment request link (optional)</span>
            <input
              type="url"
              maxLength={2048}
              value={interacUrl}
              onChange={(event) => setInteracUrl(event.target.value)}
            />
          </label>
          <p>
            Use a checkout link issued for this balance. Customers with the NomaSoft link
            can view the invoice.
          </p>
        </fieldset>
        <div className="crm-billing-actions">
          <button className="crm-primary" disabled={busy}>
            {saved.customerUrl ? 'Save payment details' : 'Create customer link'}
          </button>
          {saved.customerUrl && (
            <button
              type="button"
              className="crm-secondary"
              disabled={busy}
              onClick={() => void update(false)}
            >
              Disable customer link
            </button>
          )}
        </div>
      </form>
      {saved.customerUrl && (
        <form className="crm-billing-form" onSubmit={send}>
          <a
            className="crm-link"
            href={saved.customerUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open customer invoice
          </a>
          <fieldset disabled={busy || dirty}>
            <legend>Email invoice</legend>
            <label className="crm-field">
              <span>Recipient email</span>
              <input
                type="email"
                maxLength={254}
                required
                value={recipient}
                onChange={(event) => {
                  setRecipient(event.target.value);
                  setRequestId('');
                }}
              />
            </label>
            {dirty && <p>Save the payment details before emailing.</p>}
            <button className="crm-primary">
              {busy ? 'Working…' : 'Send invoice email'}
            </button>
          </fieldset>
        </form>
      )}
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    </section>
  );
}
