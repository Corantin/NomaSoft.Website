import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { billingSession } from '@/lib/crm/billing-session';
import { hasSession } from '@/lib/crm/auth';
import { CrmBrand } from '../brand';
import '../workspace.css';
import './billing.css';

export const metadata = {
  title: 'CRM billing',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function BillingLayout({ children }: { children: ReactNode }) {
  if (!(await billingSession())) {
    if (await hasSession()) notFound();
    redirect('/crm/login');
  }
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
