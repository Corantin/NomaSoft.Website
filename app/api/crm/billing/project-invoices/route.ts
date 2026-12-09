import { NextRequest, NextResponse } from 'next/server';
import { billingSession } from '@/lib/crm/billing-session';
import { listInvoices } from '@/lib/crm/billing-store';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const actor = await billingSession();
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  try {
    const project = request.nextUrl.searchParams.get('project') ?? undefined;
    const invoices = await listInvoices(actor, { project });
    return NextResponse.json(
      { invoices },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Unable to load invoices' }, { status: 500 });
  }
}
