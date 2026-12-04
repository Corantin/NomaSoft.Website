import {
  resource,
  scope,
  lookup,
  grant,
  chatgptClient,
  getOAuthClient,
  digest,
  supportedResource,
} from '@/lib/mcp/oauth';
import { members, MONTH } from '@/lib/crm/identity';
export async function POST(req: Request) {
  const f = await req.formData().catch(() => null);
  const fail = () =>
    Response.json(
      { error: 'invalid_grant' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  const client = getOAuthClient(f?.get('client_id'));
  if (!f || !client || (f.has('resource') && !supportedResource(f.get('resource'))))
    return fail();
  const type = f.get('grant_type');
  let email: string;
  let grantedResource: string;
  if (type === 'authorization_code') {
    if (f.get('redirect_uri') !== client.callback) return fail();
    const code = String(f.get('code'));
    const g = await lookup('code', code),
      verifier = String(f.get('code_verifier'));
    if (
      !g ||
      (g.clientId ?? chatgptClient.id) !== client.id ||
      !supportedResource(g.resource ?? resource) ||
      (f.has('resource') && f.get('resource') !== (g.resource ?? resource)) ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
      digest(verifier) !== g.challenge
    )
      return fail();
    if (!(await lookup('code', code, true))) return fail();
    email = g.email;
    grantedResource = g.resource ?? resource;
  } else if (type === 'refresh_token') {
    const refreshToken = String(f.get('refresh_token'));
    const g = await lookup('refresh', refreshToken);
    // Older refresh grants did not store a resource; bind them on renewal.
    const refreshResource = g?.resource ?? f.get('resource') ?? resource;
    if (
      !g ||
      (g.clientId ?? chatgptClient.id) !== client.id ||
      g.until <= Date.now() ||
      !supportedResource(refreshResource) ||
      (f.has('resource') && f.get('resource') !== refreshResource)
    )
      return fail();
    if (!(await lookup('refresh', refreshToken, true))) return fail();
    email = g.email;
    grantedResource = refreshResource;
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
      access_token: await grant(
        'access',
        { email, resource: grantedResource, scope },
        accessSeconds,
      ),
      refresh_token: await grant(
        'refresh',
        {
          email,
          clientId: client.id,
          resource: grantedResource,
          until: Date.now() + MONTH * 1000,
        },
        MONTH,
      ),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
