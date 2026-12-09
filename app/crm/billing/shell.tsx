import type { ReactNode } from 'react';
import CrmNavigation from '../navigation';
import '../workspace.css';
import './billing.css';

export default function BillingShell({ children }: { children: ReactNode }) {
  return (
    <main className="crm crm-billing">
      <CrmNavigation billingAccess />
      <div className="crm-billing-main">{children}</div>
    </main>
  );
}
