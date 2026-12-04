import { canRenew, hasSession } from '@/lib/crm/auth';
import { redirect } from 'next/navigation';
import Workspace from './workspace';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/crm/next-auth';
import { canManageBilling } from '@/lib/crm/identity';
import { logTimeQuery } from '@/lib/crm/log-time-link';
import './workspace.css';
export const metadata = {
  title: 'Project workspace',
  robots: { index: false, follow: false },
};
export default async function CrmPage({
  searchParams,
}: {
  searchParams: { logTime?: string | string[] };
}) {
  if (!(await hasSession())) {
    const target = canRenew() ? '/api/crm/renew' : '/crm/login';
    redirect(target + logTimeQuery(searchParams.logTime));
  }
  const session = await getServerSession(authOptions);
  return (
    <Workspace
      currentMember={session?.user?.name || ''}
      billingAccess={canManageBilling(session?.user?.email)}
    />
  );
}
