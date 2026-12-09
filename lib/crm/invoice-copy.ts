export const invoiceCopy = {
  fr: {
    locale: 'fr-CA',
    print: 'Imprimer / Enregistrer en PDF',
    title: 'Facture',
    draft: 'Brouillon',
    paid: 'Payée',
    balance: 'Solde à payer',
    proposedIssue: 'Date d’émission proposée',
    proposedDue: 'Date d’échéance proposée',
    issued: 'Émise le',
    due: 'Échéance le',
    customer: 'Facturé à',
    servicePeriod: 'Période de service ou jalon',
    headers: {
      description: 'Description',
      quantity: 'Quantité',
      rate: 'Tarif',
      amount: 'Montant',
    },
    subtotal: 'Sous-total',
    gst: 'TPS',
    qst: 'TVQ',
    total: 'Total',
    payment: 'Modalités de paiement',
    taxes: {
      'quebec-standard': '',
      'no-tax-collected': 'TPS et TVQ non perçues — fournisseur non inscrit.',
      'zero-rated': 'Fourniture détaxée.',
      exempt: 'Fourniture exonérée.',
    },
  },
  en: {
    locale: 'en-CA',
    print: 'Print / Save as PDF',
    title: 'Invoice',
    draft: 'Draft',
    paid: 'Paid',
    balance: 'Balance due',
    proposedIssue: 'Proposed issue date',
    proposedDue: 'Proposed due date',
    issued: 'Issued on',
    due: 'Due on',
    customer: 'Bill to',
    servicePeriod: 'Service period or milestone',
    headers: {
      description: 'Description',
      quantity: 'Quantity',
      rate: 'Rate',
      amount: 'Amount',
    },
    subtotal: 'Subtotal',
    gst: 'GST',
    qst: 'QST',
    total: 'Total',
    payment: 'Payment instructions',
    taxes: {
      'quebec-standard': '',
      'no-tax-collected': 'GST and QST not collected — supplier not registered.',
      'zero-rated': 'Zero-rated supply.',
      exempt: 'Exempt supply.',
    },
  },
} as const;

export const frenchAdvanceDescription =
  'Acompte sur les services du projet, à déduire d’une prochaine facture';

const frenchInvoiceDate = new Intl.DateTimeFormat('fr-CA', {
  dateStyle: 'long',
  timeZone: 'UTC',
});

export function formatInvoiceDate(date: string, language: keyof typeof invoiceCopy) {
  return language === 'fr' ? frenchInvoiceDate.format(new Date(date + 'T00:00:00Z')) : date;
}
