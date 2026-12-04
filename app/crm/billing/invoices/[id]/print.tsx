'use client';

export default function PrintInvoice({ label }: { label: string }) {
  return (
    <button className="crm-primary crm-invoice-print" onClick={() => window.print()}>
      {label}
    </button>
  );
}
