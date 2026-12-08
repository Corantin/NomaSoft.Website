import Link from 'next/link';
import type { ReactNode } from 'react';
import { CrmBrand } from '../brand';
import '../workspace.css';
import './billing.css';

export default function BillingShell({ children }: { children: ReactNode }) {
  return (
    <main className="crm crm-billing">
      <header className="crm-topbar">
        <CrmBrand />
        <nav aria-label="Billing navigation">
          <Link href="/crm">Projects</Link>
          <Link href={{ pathname: '/crm/billing' }}>Invoices</Link>
          <Link href={{ pathname: '/crm/billing/settings' }}>Issuer settings</Link>
        </nav>
      </header>
      <div className="crm-billing-main">{children}</div>
    </main>
  );
}
