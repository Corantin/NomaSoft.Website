'use client';

export default function PrintInvoice() {
  return (
    <button className="crm-primary crm-invoice-print" onClick={() => window.print()}>
      Print / Save as PDF
    </button>
  );
}
