import { issuerForRequest, scope } from '@/lib/mcp/oauth';
export const dynamic = 'force-dynamic';
export function GET(req: Request) {
  const issuer = issuerForRequest(req);
  return Response.json(
    {
      resource: issuer + '/api/mcp',
      authorization_servers: [issuer],
      scopes_supported: [scope],
      bearer_methods_supported: ['header'],
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
