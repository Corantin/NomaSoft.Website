import { notFound } from 'next/navigation';
import { issuerId } from '@/lib/crm/billing-model';
import { billingSession } from '@/lib/crm/billing-session';
import { getIssuerSettings } from '@/lib/crm/billing-store';
import IssuerForm from './issuer-form';

export default async function IssuerSettingsPage({
  searchParams,
}: {
  searchParams: { issuer?: string };
}) {
  const actor = await billingSession();
  if (!actor) notFound();
  const selection = issuerId.safeParse(searchParams.issuer);
  const issuer = selection.success ? selection.data : 'nomasoft-inc';
  const settings = await getIssuerSettings(actor, issuer);
  return <IssuerForm key={issuer} issuer={issuer} settings={settings} />;
}
