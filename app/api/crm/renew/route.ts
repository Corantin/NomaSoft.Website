import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/crm/next-auth';
import { clearAuthCookies, issueAccess } from '@/lib/crm/auth';
import { logTimeQuery } from '@/lib/crm/log-time-link';
export const dynamic = 'force-dynamic';
async function renew() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    clearAuthCookies();
    return false;
  }
  await issueAccess(session.user.email);
  return true;
}

export async function GET(request: Request) {
  const query = logTimeQuery(new URL(request.url).searchParams.get('logTime'));
  redirect(((await renew()) ? '/crm' : '/crm/login') + query);
}
export async function POST(request: Request) {
  if (request.headers.get('x-nomasoft-crm') !== '1')
    return new Response(null, { status: 403 });
  return new Response(null, {
    status: (await renew()) ? 204 : 401,
    headers: { 'Cache-Control': 'no-store' },
  });
}
