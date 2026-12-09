import { getServerSession } from 'next-auth';
import { notFound } from 'next/navigation';
import { invoiceDetails } from '@/lib/crm/billing-model';
import { invoiceInteracUrl, readPublicInvoice } from '@/lib/crm/billing-store';
import { canManageBilling } from '@/lib/crm/identity';
import { authOptions } from '@/lib/crm/next-auth';
import { CrmBrand } from '@/app/crm/brand';
import CrmNavigation from '@/app/crm/navigation';
import InvoiceDocument from '@/app/crm/billing/invoices/[id]/document';
import { invoiceCopy } from '@/lib/crm/invoice-copy';
import '@/app/crm/workspace.css';
import '@/app/crm/billing/billing.css';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Invoice · Facture',
  robots: { index: false, follow: false, nocache: true },
};

export default async function CustomerInvoicePage({
  params,
}: {
  params: { token: string };
}) {
  const [invoice, session] = await Promise.all([
    readPublicInvoice(params.token),
    getServerSession(authOptions),
  ]);
  if (!invoice?.delivery) notFound();
  const email = session?.user?.email;
  const { language, paymentInstructions } = invoiceDetails(invoice);
  const french = language === 'fr';
  const copy = invoiceCopy[language];
  const locale = copy.locale;
  const balanceCents = invoice.delivery.balanceCents;
  const amount = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: invoice.profile.currency,
  }).format(balanceCents / 100);
  const checkout = invoiceInteracUrl(invoice);
  return (
    <main className="crm crm-billing">
      {email ? (
        <CrmNavigation billingAccess={canManageBilling(email)} />
      ) : (
        <header className="crm-topbar">
          <CrmBrand />
        </header>
      )}
      <div className="crm-billing-main" lang={locale}>
        <section
          id="interac-instructions"
          className="crm-customer-payment"
          aria-label={french ? 'Paiement de la facture' : 'Invoice payment'}
        >
          <div>
            {balanceCents === 0 && (
              <span className="crm-invoice-paid-tag">{copy.paid}</span>
            )}
            <p>{copy.balance}</p>
            <strong>
              {amount} {invoice.profile.currency}
            </strong>
          </div>
          {balanceCents > 0 &&
            (checkout ? (
              <a className="crm-primary" href={checkout} rel="noreferrer">
                {french ? 'Payer par Interac' : 'Pay with Interac'}
              </a>
            ) : (
              <div className="crm-customer-instructions">
                <h2>{french ? 'Effectuer un paiement' : 'Make a payment'}</h2>
                <p>{paymentInstructions}</p>
              </div>
            ))}
        </section>
        <InvoiceDocument invoice={invoice} />
      </div>
    </main>
  );
}
