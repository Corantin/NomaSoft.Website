import {
  invoiceCreditCents,
  invoiceBalanceCents,
  invoiceDetails,
  type Invoice,
  type InvoiceDraft,
} from '@/lib/crm/billing-model';
import PrintInvoice from './print';
import { formatInvoiceDate, invoiceCopy } from '@/lib/crm/invoice-copy';

export default function InvoiceDocument({
  invoice,
}: {
  invoice: Invoice | InvoiceDraft;
}) {
  const { profile, input } = invoice;
  const details = invoiceDetails(invoice);
  const language = details.language;
  const copy = invoiceCopy[language];
  const formatter = new Intl.NumberFormat(copy.locale, {
    style: 'currency',
    currency: profile.currency,
  });
  const money = (cents: number) => formatter.format(cents / 100);
  const issued = 'number' in invoice ? invoice : undefined;
  const paid = issued && !issued.voidedAt && invoiceBalanceCents(issued) === 0;
  const editedAt = issued?.edits?.at(-1)?.at;
  const creditCents = issued ? invoiceCreditCents(issued) : 0;
  const taxNote = copy.taxes[input.taxTreatment];
  const showRate = invoice.lines.some(({ rateCents }) => typeof rateCents === 'number');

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
            <strong>{issued ? issued.number : copy.draft}</strong>
            {paid && (
              <p>
                <strong>{copy.paid}</strong>
              </p>
            )}
            {issued?.voidedAt && (
              <p>
                <strong>{language === 'fr' ? 'Annulée' : 'Void'}</strong>
              </p>
            )}
            <p>
              {issued ? copy.issued : copy.proposedIssue}{' '}
              {formatInvoiceDate(invoice.issuedOn, language)}
            </p>
            {editedAt && (
              <p>
                {language === 'fr' ? 'Révisée le' : 'Revised on'}{' '}
                {new Intl.DateTimeFormat(copy.locale, {
                  timeZone: 'America/Toronto',
                  dateStyle: 'medium',
                }).format(new Date(editedAt))}
              </p>
            )}
            <p>
              {issued ? copy.due : copy.proposedDue}{' '}
              {formatInvoiceDate(invoice.dueOn, language)}
            </p>
          </div>
        </header>
        <section>
          <h2>{copy.customer}</h2>
          <strong>{details.customerName}</strong>
          {details.customerAddress && <p>{details.customerAddress}</p>}
          {details.servicePeriod && (
            <p>
              <strong>{copy.servicePeriod}</strong> · {details.servicePeriod}
            </p>
          )}
        </section>
        <table>
          <thead>
            <tr>
              <th scope="col">{copy.headers.description}</th>
              <th scope="col">{copy.headers.quantity}</th>
              {showRate && <th scope="col">{copy.headers.rate}</th>}
              <th scope="col">{copy.headers.amount}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={index}>
                <td>{details.lineDescriptions[index]}</td>
                <td>
                  {line.minutes
                    ? new Intl.NumberFormat(copy.locale, {
                        maximumFractionDigits: 4,
                      }).format(line.minutes / 60) + ' h'
                    : '1'}
                </td>
                {showRate && (
                  <td>
                    {typeof line.rateCents === 'number'
                      ? money(line.rateCents) + '/h'
                      : '—'}
                  </td>
                )}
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
          {creditCents > 0 && (
            <>
              <div>
                <dt>
                  {language === 'fr'
                    ? 'Crédit d’avance appliqué'
                    : 'Advance credit applied'}
                </dt>
                <dd>{money(-creditCents)}</dd>
              </div>
              <div>
                <dt>{language === 'fr' ? 'Total après crédit' : 'Total after credit'}</dt>
                <dd>
                  {money(invoice.totalCents - creditCents)} {profile.currency}
                </dd>
              </div>
            </>
          )}
          {paid && (
            <div>
              <dt>{copy.balance}</dt>
              <dd>
                {money(0)} {profile.currency}
              </dd>
            </div>
          )}
        </dl>
        <section>
          <h2>{copy.payment}</h2>
          <p>{details.paymentInstructions}</p>
          {taxNote && <p>{taxNote}</p>}
        </section>
      </article>
    </>
  );
}
