import { issuerForRequest, scope } from '@/lib/mcp/oauth';
export const dynamic = 'force-dynamic';
export function GET(req: Request) {
  const issuer = issuerForRequest(req);
  return Response.json(
    {
      issuer,
      authorization_endpoint: issuer + '/crm/connect',
      token_endpoint: issuer + '/api/crm/oauth/token',
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: [scope],
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
