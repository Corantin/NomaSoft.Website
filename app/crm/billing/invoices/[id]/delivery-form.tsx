'use client';

import { ArrowUpRight, Check, Link2, Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { cadInputToCents, type InvoiceEmailReceipt } from '@/lib/crm/billing-model';
import { emailInvoice, saveDelivery } from '../../actions';

type Delivery = {
  revision: string;
  customerUrl: string | null;
  balanceCents: number;
  collectibleCents: number;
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
  initialRecipient,
}: {
  invoiceId: string;
  initial: Delivery;
  initialRecipient: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [balance, setBalance] = useState((initial.balanceCents / 100).toFixed(2));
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
  const [recipient, setRecipient] = useState(lastEmail?.recipient ?? initialRecipient);
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState<'save' | 'balance' | 'disable' | 'send' | null>(null);
  const [notice, setNotice] = useState<{ message: string; error: boolean }>();
  const balanceCents = cadInputToCents(balance);
  const dirty =
    balance === '' ||
    balanceCents !== saved.balanceCents ||
    interacUrl.trim() !== saved.interacUrl;

  async function update(mode: 'save' | 'balance' | 'disable') {
    if (busy) return;
    setNotice(undefined);
    setBusy(mode);
    const enabled = mode === 'save' || (mode === 'balance' && !!saved.customerUrl);
    try {
      const result = await saveDelivery({
        invoiceId,
        revision: saved.revision,
        enabled,
        balanceCents: mode === 'disable' ? saved.balanceCents : balanceCents,
        interacUrl: enabled ? interacUrl.trim() : '',
      });
      if (result.data) {
        setSaved(result.data);
        setInteracUrl(result.data.interacUrl);
        setBalance((result.data.balanceCents / 100).toFixed(2));
        if (result.data.balanceCents !== saved.balanceCents) router.refresh();
        setRequestId('');
        setNotice({
          message:
            mode === 'balance'
              ? 'Payment balance recorded.'
              : enabled
                ? 'Customer link saved.'
                : 'Customer link disabled.',
          error: false,
        });
      } else setNotice({ message: result.error, error: true });
    } catch {
      setNotice({
        message: 'The customer link could not be saved. Try again.',
        error: true,
      });
    } finally {
      setBusy(null);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || dirty || !saved.customerUrl) return;
    const id = requestId || crypto.randomUUID();
    setRequestId(id);
    setNotice(undefined);
    setBusy('send');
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
      } else setNotice({ message: result.error, error: true });
    } catch {
      setNotice({
        message: 'Email delivery could not be confirmed. Retry the same send.',
        error: true,
      });
    } finally {
      setBusy(null);
    }
  }

  const emailHelp = !saved.customerUrl
    ? 'Create the customer link to enable sending.'
    : dirty
      ? 'Save the payment details to send the updated link.'
      : '';

  return (
    <section className="crm-billing-delivery" aria-labelledby="delivery-title">
      <h2 id="delivery-title">Share invoice</h2>
      <div className="crm-delivery-grid">
        <form
          className="crm-delivery-card"
          aria-labelledby="payment-page-title"
          onSubmit={(event) => {
            event.preventDefault();
            void update('save');
          }}
        >
          <h3 id="payment-page-title">
            <Link2 size={16} aria-hidden="true" />
            Payment page
          </h3>
          <label className="crm-field">
            <span>Remaining balance (CAD)</span>
            <input
              type="number"
              min="0"
              max={saved.collectibleCents / 100}
              step=".01"
              required
              disabled={!!busy}
              value={balance}
              onChange={(event) => setBalance(event.target.value)}
            />
          </label>
          <label className="crm-field">
            <span>Interac payment request link (optional)</span>
            <input
              type="url"
              maxLength={2048}
              disabled={!!busy}
              value={interacUrl}
              aria-describedby="interac-link-help"
              onChange={(event) => setInteracUrl(event.target.value)}
            />
          </label>
          <p id="interac-link-help" className="crm-delivery-help">
            Paste an Interac payment request URL for this balance, or leave it blank to
            show the invoice’s payment instructions.
          </p>
          <div className="crm-billing-actions crm-delivery-actions">
            <button
              className="crm-primary"
              disabled={!!busy || (!!saved.customerUrl && !dirty)}
            >
              {busy === 'save'
                ? 'Saving…'
                : saved.customerUrl
                  ? 'Save changes'
                  : 'Create customer link'}
            </button>
            {!saved.customerUrl && (
              <button
                type="button"
                className="crm-secondary"
                disabled={
                  !!busy ||
                  !Number.isFinite(balanceCents) ||
                  balanceCents === saved.balanceCents
                }
                onClick={() => void update('balance')}
              >
                {busy === 'balance' ? 'Saving…' : 'Record balance'}
              </button>
            )}
            {saved.customerUrl && (
              <a
                className="crm-link"
                href={saved.customerUrl}
                target="_blank"
                rel="noreferrer"
              >
                Open customer link <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
          {saved.customerUrl && (
            <button
              type="button"
              className="crm-disable-customer-link"
              disabled={!!busy}
              onClick={() => void update('disable')}
            >
              {busy === 'disable' ? 'Disabling…' : 'Disable customer link'}
            </button>
          )}
        </form>
        <form
          className="crm-delivery-card"
          aria-labelledby="email-invoice-title"
          onSubmit={send}
        >
          <h3 id="email-invoice-title">
            <Mail size={16} aria-hidden="true" />
            Email invoice
          </h3>
          <label className="crm-field">
            <span>Send to email</span>
            <input
              type="email"
              autoComplete="off"
              maxLength={254}
              required
              disabled={!!busy}
              value={recipient}
              placeholder="client@example.com"
              onChange={(event) => {
                setRecipient(event.target.value);
                setRequestId('');
              }}
            />
          </label>
          {emailHelp && (
            <p id="email-send-help" className="crm-delivery-help">
              {emailHelp}
            </p>
          )}
          <div className="crm-billing-actions">
            <button
              className="crm-primary"
              disabled={!!busy || !!emailHelp || !recipient.trim()}
              aria-describedby={emailHelp ? 'email-send-help' : undefined}
            >
              {busy === 'send' ? 'Sending…' : 'Send invoice email'}
            </button>
          </div>
          <div className="crm-delivery-status" role="status">
            {lastEmail ? (
              <>
                <Check size={16} aria-hidden="true" />
                <div>
                  <p>
                    Last sent to <strong>{lastEmail.recipient}</strong>
                  </p>
                  <time dateTime={lastEmail.acceptedAt}>
                    {sentAt.format(new Date(lastEmail.acceptedAt))}
                  </time>
                </div>
              </>
            ) : (
              <p>No invoice email recorded yet.</p>
            )}
          </div>
        </form>
      </div>
      {notice && (
        <p className="crm-delivery-notice" role={notice.error ? 'alert' : 'status'}>
          {notice.message}
        </p>
      )}
    </section>
  );
}
