import 'server-only';
import { getServerSession } from 'next-auth';
import { authOptions } from './next-auth';
import { canManageBilling } from './identity';

export async function billingSession() {
  const email = (await getServerSession(authOptions))?.user?.email;
  return canManageBilling(email) ? email : null;
}
