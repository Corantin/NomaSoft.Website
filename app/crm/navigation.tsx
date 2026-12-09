'use client';

import { signOut } from 'next-auth/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CrmBrand } from './brand';

const links = [
  { href: '/crm', label: 'Projects' },
  { href: '/crm/billing', label: 'Invoices' },
  { href: '/crm/billing/settings', label: 'Issuer settings' },
] as const;

export default function CrmNavigation({ billingAccess }: { billingAccess: boolean }) {
  const pathname = usePathname();
  const current = pathname.startsWith('/crm/billing/settings')
    ? '/crm/billing/settings'
    : pathname.startsWith('/crm/billing') ||
        pathname.startsWith('/crm/invoice-drafts/') ||
        pathname.startsWith('/pay/')
      ? '/crm/billing'
      : '/crm';
  const available = billingAccess ? links : links.slice(0, 1);

  return (
    <header className="crm-topbar">
      <CrmBrand />
      <nav className="crm-navigation" aria-label="CRM navigation">
        {available.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={
              href === current ? (href === pathname ? 'page' : 'location') : undefined
            }
          >
            {label}
          </Link>
        ))}
      </nav>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void signOut({ callbackUrl: '/crm/login' });
        }}
      >
        <button className="crm-secondary" type="submit">
          Sign out
        </button>
      </form>
    </header>
  );
}
