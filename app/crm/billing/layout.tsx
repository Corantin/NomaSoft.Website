import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { billingSession } from '@/lib/crm/billing-session';
import { hasSession } from '@/lib/crm/auth';
import BillingShell from './shell';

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
  return <BillingShell>{children}</BillingShell>;
}
