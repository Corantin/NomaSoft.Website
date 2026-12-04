import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/crm/next-auth';
import {
  resource,
  scope,
  grant,
  getAuthorizationClient,
  supportedOrigin,
  issuerForResource,
  issuerForRequest,
} from '@/lib/mcp/oauth';
export async function POST(req: Request) {
  if (!supportedOrigin(req.headers.get('origin')))
    return new Response(null, { status: 403 });
  const email = (await getServerSession(authOptions))?.user?.email;
  if (!email) return new Response(null, { status: 401 });
  const form = await req.formData(),
    q = new URLSearchParams(String(form.get('request')));
  const client = getAuthorizationClient(q);
  if (!client) return new Response(null, { status: 400 });
  const url = new URL(client.callback);
  url.searchParams.set(
    'iss',
    issuerForResource(q.get('resource'), issuerForRequest(req)),
  );
  if (q.has('state')) url.searchParams.set('state', q.get('state')!);
  if (form.get('decision') === 'allow')
    url.searchParams.set(
      'code',
      await grant(
        'code',
        {
          email,
          clientId: client.id,
          resource: q.get('resource') || resource,
          scope,
          challenge: q.get('code_challenge'),
        },
        180,
      ),
    );
  else url.searchParams.set('error', 'access_denied');
  return Response.redirect(url, 303);
}
