import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { getInvoice } from '@/lib/crm/billing-store';
import PrintInvoice from './print';

export default async function InvoicePage({ params }: { params: { id: string } }) {
  const actor = await billingSession();
  if (!actor) notFound();
  const invoice = await getInvoice(actor, params.id);
  if (!invoice) notFound();
  const { profile, input } = invoice;
  const money = (cents: number) =>
    new Intl.NumberFormat('fr-CA', {
      style: 'currency',
      currency: profile.currency,
    }).format(cents / 100);
  const taxNote = {
    'quebec-standard': '',
    'no-tax-collected': 'TPS et TVQ non perçues — fournisseur non inscrit.',
    'zero-rated': 'Fourniture détaxée.',
    exempt: 'Fourniture exonérée.',
  }[input.taxTreatment];

  return (
    <>
      <PrintInvoice />
      <article className="crm-invoice-paper" lang="fr-CA">
        <header>
          <div>
            <strong>{profile.legalName}</strong>
            <p>{profile.address}</p>
            <p>{profile.billingEmail}</p>
            {profile.neq && <p>NEQ {profile.neq}</p>}
          </div>
          <div>
            <h1>Facture</h1>
            <strong>{invoice.number}</strong>
            <p>Émise le {invoice.issuedOn}</p>
            <p>Échéance le {invoice.dueOn}</p>
          </div>
        </header>
        <section>
          <h2>Facturé à</h2>
          <strong>{input.customerName}</strong>
          <p>{input.customerAddress}</p>
          <p>{input.servicePeriod}</p>
        </section>
        <table>
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col">Quantité</th>
              <th scope="col">Tarif</th>
              <th scope="col">Montant</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={index}>
                <td>{line.description}</td>
                <td>
                  {line.minutes
                    ? new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 4 }).format(
                        line.minutes / 60,
                      ) + ' h'
                    : '1'}
                </td>
                <td>{line.rateCents ? money(line.rateCents) + '/h' : '—'}</td>
                <td>{money(line.amountCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="crm-invoice-totals">
          <div>
            <dt>Sous-total</dt>
            <dd>{money(invoice.subtotalCents)}</dd>
          </div>
          {profile.gst.status === 'registered' && (
            <div>
              <dt>TPS · {profile.gst.number}</dt>
              <dd>{money(invoice.gstCents)}</dd>
            </div>
          )}
          {profile.qst.status === 'registered' && (
            <div>
              <dt>TVQ · {profile.qst.number}</dt>
              <dd>{money(invoice.qstCents)}</dd>
            </div>
          )}
          <div>
            <dt>Total</dt>
            <dd>
              {money(invoice.totalCents)} {profile.currency}
            </dd>
          </div>
        </dl>
        <section>
          <h2>Modalités de paiement</h2>
          <p>{profile.paymentInstructions}</p>
          {taxNote && <p>{taxNote}</p>}
        </section>
      </article>
    </>
  );
}
