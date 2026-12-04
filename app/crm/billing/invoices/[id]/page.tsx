import { notFound } from 'next/navigation';
import { billingSession } from '@/lib/crm/billing-session';
import { getInvoice } from '@/lib/crm/billing-store';
import { invoicePaymentInstructions } from '@/lib/crm/billing-model';
import PrintInvoice from './print';
import { invoiceCopy } from './copy';

export default async function InvoicePage({ params }: { params: { id: string } }) {
  const actor = await billingSession();
  if (!actor) notFound();
  const invoice = await getInvoice(actor, params.id);
  if (!invoice) notFound();
  const { profile, input } = invoice;
  const language = input.language ?? 'fr';
  const copy = invoiceCopy[language];
  const money = (cents: number) =>
    new Intl.NumberFormat(copy.locale, {
      style: 'currency',
      currency: profile.currency,
    }).format(cents / 100);
  const taxNote = copy.taxes[input.taxTreatment];

  return (
    <>
      <PrintInvoice label={copy.print} />
      <article className="crm-invoice-paper" lang={copy.locale}>
        <header>
          <div>
            <strong>{profile.legalName}</strong>
            <p>{profile.address}</p>
            <p>{profile.billingEmail}</p>
            {profile.neq && <p>NEQ {profile.neq}</p>}
          </div>
          <div>
            <h1>{copy.title}</h1>
            <strong>{invoice.number}</strong>
            <p>
              {copy.issued} {invoice.issuedOn}
            </p>
            <p>
              {copy.due} {invoice.dueOn}
            </p>
          </div>
        </header>
        <section>
          <h2>{copy.customer}</h2>
          <strong>{input.customerName}</strong>
          <p>{input.customerAddress}</p>
          <p>{input.servicePeriod}</p>
        </section>
        <table>
          <thead>
            <tr>
              {copy.headers.map((header) => (
                <th scope="col" key={header}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={index}>
                <td>{line.description}</td>
                <td>
                  {line.minutes
                    ? new Intl.NumberFormat(copy.locale, {
                        maximumFractionDigits: 4,
                      }).format(line.minutes / 60) + ' h'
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
            <dt>{copy.subtotal}</dt>
            <dd>{money(invoice.subtotalCents)}</dd>
          </div>
          {profile.gst.status === 'registered' && (
            <div>
              <dt>
                {copy.gst} · {profile.gst.number}
              </dt>
              <dd>{money(invoice.gstCents)}</dd>
            </div>
          )}
          {profile.qst.status === 'registered' && (
            <div>
              <dt>
                {copy.qst} · {profile.qst.number}
              </dt>
              <dd>{money(invoice.qstCents)}</dd>
            </div>
          )}
          <div>
            <dt>{copy.total}</dt>
            <dd>
              {money(invoice.totalCents)} {profile.currency}
            </dd>
          </div>
        </dl>
        <section>
          <h2>{copy.payment}</h2>
          <p>{invoicePaymentInstructions(profile, language)}</p>
          {taxNote && <p>{taxNote}</p>}
        </section>
      </article>
    </>
  );
}
