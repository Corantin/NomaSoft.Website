import { redirect } from 'next/navigation';
import { hasSession } from '@/lib/crm/auth';
import { LoginForm } from './form';
import { invoiceDraftLogin } from '@/lib/crm/invoice-draft-link';
import { logTimeQuery } from '@/lib/crm/log-time-link';
import { CrmBrand } from '../brand';
import '../workspace.css';

export const metadata = {
  title: 'Sign in to NomaSoft CRM',
  robots: { index: false, follow: false },
};
export default async function Login({
  searchParams,
}: {
  searchParams: {
    logTime?: string | string[];
    invoiceDraft?: string | string[];
    invoiceDraftEdit?: string | string[];
  };
}) {
  const draft = invoiceDraftLogin(
    searchParams.invoiceDraft,
    searchParams.invoiceDraftEdit === '1',
  );
  const query = draft?.query ?? logTimeQuery(searchParams.logTime);
  if (await hasSession()) redirect(draft?.destination ?? '/crm' + query);
  return (
    <main className="crm crm-login">
      <section aria-labelledby="login-heading">
        <CrmBrand />
        <h1 id="login-heading">Sign in to your workspace</h1>
        <LoginForm returnTo={query} />
      </section>
    </main>
  );
}
