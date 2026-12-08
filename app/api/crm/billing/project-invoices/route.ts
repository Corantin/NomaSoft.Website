import { NextResponse } from 'next/server';
import { billingSession } from '@/lib/crm/billing-session';
import { getBillingOverview } from '@/lib/crm/billing-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await billingSession();
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  try {
    const { invoices } = await getBillingOverview(actor);
    return NextResponse.json({ invoices });
  } catch {
    return NextResponse.json({ error: 'Unable to load invoices' }, { status: 500 });
  }
}
