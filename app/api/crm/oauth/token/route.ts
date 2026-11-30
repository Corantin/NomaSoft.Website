import {
  resource,
  scope,
  lookup,
  grant,
  clientId,
  callback,
  digest,
} from '@/lib/mcp/oauth';
import { members, MONTH } from '@/lib/crm/identity';
export async function POST(req: Request) {
  const f = await req.formData().catch(() => null);
  const fail = () =>
    Response.json(
      { error: 'invalid_grant' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  if (
    !f ||
    f.get('client_id') !== clientId ||
    (f.has('resource') && f.get('resource') !== resource)
  )
    return fail();
  const type = f.get('grant_type');
  let email: string;
  if (type === 'authorization_code') {
    const g = await lookup('code', String(f.get('code')), true),
      verifier = String(f.get('code_verifier'));
    if (
      !g ||
      f.get('redirect_uri') !== callback ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
      digest(verifier) !== g.challenge
    )
      return fail();
    email = g.email;
  } else if (type === 'refresh_token') {
    const g = await lookup('refresh', String(f.get('refresh_token')), true);
    if (!g || g.until <= Date.now()) return fail();
    email = g.email;
  } else return fail();
  if (!members.has(email)) return fail();
  // A connection stays authorized for 30 days after its last token refresh.
  // Access tokens stay short-lived so the OAuth client refreshes automatically.
  const accessSeconds = 15 * 60;
  return Response.json(
    {
      token_type: 'Bearer',
      scope,
      expires_in: accessSeconds,
      access_token: await grant('access', { email, resource, scope }, accessSeconds),
      refresh_token: await grant(
        'refresh',
        { email, until: Date.now() + MONTH * 1000 },
        MONTH,
      ),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
