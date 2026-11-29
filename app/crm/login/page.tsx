import { Layers3 } from 'lucide-react';
import { redirect } from 'next/navigation';
import { hasSession } from '@/lib/crm/auth';
import { LoginForm } from './form';
import { logTimeQuery } from '@/lib/crm/log-time-link';
import '../workspace.css';

export const metadata = {
  title: 'Sign in to NomaSoft CRM',
  robots: { index: false, follow: false },
};
export default async function Login({
  searchParams,
}: {
  searchParams: { logTime?: string | string[] };
}) {
  const query = logTimeQuery(searchParams.logTime);
  if (await hasSession()) redirect('/crm' + query);
  return (
    <main className="crm crm-login">
      <section aria-labelledby="login-heading">
        <div className="crm-login-brand">
          <Layers3 aria-hidden="true" size={22} />
          NomaSoft
        </div>
        <h1 id="login-heading">Sign in to your workspace</h1>
        <LoginForm returnTo={query} />
      </section>
    </main>
  );
}
