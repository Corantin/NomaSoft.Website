import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/crm/next-auth';
import { clearAuthCookies, issueAccess } from '@/lib/crm/auth';
import { invoiceDraftLogin } from '@/lib/crm/invoice-draft-link';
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
  const params = new URL(request.url).searchParams;
  const draft = invoiceDraftLogin(
    params.get('invoiceDraft'),
    params.get('invoiceDraftEdit') === '1',
  );
  const query = draft?.query ?? logTimeQuery(params.get('logTime'));
  if (!(await renew())) redirect('/crm/login' + query);
  redirect(draft?.destination ?? '/crm' + query);
}
export async function POST(request: Request) {
  if (request.headers.get('x-nomasoft-crm') !== '1')
    return new Response(null, { status: 403 });
  return new Response(null, {
    status: (await renew()) ? 204 : 401,
    headers: { 'Cache-Control': 'no-store' },
  });
}
