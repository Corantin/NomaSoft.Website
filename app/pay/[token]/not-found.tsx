import Link from 'next/link';
import { CrmBrand } from '@/app/crm/brand';
import '@/app/crm/workspace.css';
import '@/app/crm/billing/billing.css';

export default function InvoiceLinkUnavailable() {
  return (
    <main className="crm crm-billing">
      <header className="crm-topbar">
        <CrmBrand />
      </header>
      <div className="crm-billing-main">
        <div className="crm-title">
          <h1>
            <span lang="fr">Lien de facture indisponible</span> / Invoice link unavailable
          </h1>
        </div>
        <section className="crm-content">
          <p lang="fr">
            Demandez un nouveau lien à la personne qui vous a envoyé la facture.
          </p>
          <p>Ask the invoice sender for a new link.</p>
          <Link href="/">NomaSoft</Link>
        </section>
      </div>
    </main>
  );
}
