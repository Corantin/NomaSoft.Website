'use client';

import { Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { cancelInvoice } from './actions';

export default function InvoiceRowActions({
  invoiceId,
  number,
  revision,
}: {
  invoiceId: string;
  number: string;
  revision: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function confirmVoid() {
    if (
      busy ||
      !window.confirm(
        `Void invoice ${number}? Its customer link will stop working. The invoice will remain in the history as void.`,
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      const result = await cancelInvoice({ invoiceId, revision });
      if (result.data) router.refresh();
      else setError(result.error);
    } catch {
      setError('Could not void this invoice.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="crm-invoice-row-actions">
      <Link
        className="crm-secondary"
        aria-label={'Edit invoice ' + number}
        title="Edit invoice"
        href={{ pathname: `/crm/billing/invoices/${invoiceId}/edit` }}
      >
        <Pencil size={15} aria-hidden="true" />
      </Link>
      <button
        type="button"
        className="crm-secondary"
        aria-label={'Void invoice ' + number}
        title="Void invoice"
        disabled={busy}
        onClick={confirmVoid}
      >
        <Trash2 size={15} aria-hidden="true" />
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
