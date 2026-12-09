import 'server-only';
import PdfPrinter from 'pdfmake';
import fonts from 'pdfmake/build/vfs_fonts';
import type { TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import {
  invoiceBalanceCents,
  invoiceCreditCents,
  invoiceDetails,
  type Invoice,
} from './billing-model';
import { formatInvoiceDate, invoiceCopy } from './invoice-copy';

const roboto = {
  normal: Buffer.from(fonts['Roboto-Regular.ttf'], 'base64'),
  bold: Buffer.from(fonts['Roboto-Medium.ttf'], 'base64'),
};

export async function invoicePdf(invoice: Invoice): Promise<Buffer> {
  const { profile, lines } = invoice;
  const details = invoiceDetails(invoice);
  const copy = invoiceCopy[details.language];
  const french = details.language === 'fr';
  const money = new Intl.NumberFormat(copy.locale, {
    style: 'currency',
    currency: profile.currency,
  });
  const quantity = new Intl.NumberFormat(copy.locale, { maximumFractionDigits: 4 });
  const amount = (cents: number) => money.format(cents / 100);
  const right = (text: string) => ({ text, alignment: 'right' as const });
  const showRate = lines.some(({ rateCents }) => rateCents !== undefined);
  const headers = [
    copy.headers.description,
    right(copy.headers.quantity),
    ...(showRate ? [right(copy.headers.rate)] : []),
    right(copy.headers.amount),
  ];
  const items = lines.map((line, index) => [
    details.lineDescriptions[index],
    right(line.minutes ? quantity.format(line.minutes / 60) + ' h' : '1'),
    ...(showRate
      ? [right(line.rateCents === undefined ? '—' : amount(line.rateCents) + '/h')]
      : []),
    right(amount(line.amountCents)),
  ]);
  const credits = invoiceCreditCents(invoice);
  const amounts: TableCell[][] = [[copy.subtotal, right(amount(invoice.subtotalCents))]];
  if (profile.gst.status === 'registered')
    amounts.push([
      copy.gst + ' · ' + profile.gst.number,
      right(amount(invoice.gstCents)),
    ]);
  if (profile.qst.status === 'registered')
    amounts.push([
      copy.qst + ' · ' + profile.qst.number,
      right(amount(invoice.qstCents)),
    ]);
  amounts.push([
    { text: copy.total, bold: true },
    {
      text: amount(invoice.totalCents) + ' ' + profile.currency,
      bold: true,
      alignment: 'right',
    },
  ]);
  if (credits)
    amounts.push([
      french ? 'Crédit d’avance appliqué' : 'Advance credit applied',
      right(amount(-credits)),
    ]);
  if (invoice.delivery)
    amounts.push([
      french ? 'Solde à payer' : 'Balance due',
      right(amount(invoiceBalanceCents(invoice))),
    ]);

  const edited = invoice.edits?.at(-1)?.at;
  const definition: TDocumentDefinitions = {
    pageSize: 'LETTER',
    pageMargins: [44, 46, 44, 44],
    language: copy.locale,
    info: {
      title: copy.title + ' ' + invoice.number,
      author: profile.legalName,
      // Keep attachment bytes stable when Resend retries an identical request.
      creationDate: new Date(invoice.issuedOn + 'T12:00:00Z'),
      ...(edited ? { modDate: new Date(edited) } : {}),
    },
    defaultStyle: { font: 'Roboto', fontSize: 10, color: '#191622' },
    styles: {
      title: { fontSize: 24, bold: true, color: '#332464' },
      section: { fontSize: 10, bold: true, color: '#56477b', margin: [0, 0, 0, 5] },
      tableHeader: { bold: true, fillColor: '#f0ecfa' },
    },
    footer: (page, total) => ({
      text: invoice.number + '  ·  ' + page + ' / ' + total,
      alignment: 'right',
      margin: [44, 10, 44, 0],
      fontSize: 9,
      color: '#615b6e',
    }),
    content: [
      {
        columns: [
          {
            width: '*',
            stack: [
              { text: profile.legalName, bold: true, fontSize: 13 },
              profile.address,
              profile.billingEmail,
              ...(profile.neq ? ['NEQ ' + profile.neq] : []),
            ],
          },
          {
            width: 190,
            alignment: 'right',
            stack: [
              { text: copy.title, style: 'title' },
              { text: invoice.number, bold: true, margin: [0, 2, 0, 7] },
              ...(invoice.voidedAt
                ? [{ text: french ? 'Annulée' : 'Void', bold: true }]
                : []),
              copy.issued + ' ' + formatInvoiceDate(invoice.issuedOn, details.language),
              copy.due + ' ' + formatInvoiceDate(invoice.dueOn, details.language),
              ...(edited
                ? [
                    (french ? 'Révisée le ' : 'Revised on ') +
                      new Intl.DateTimeFormat(copy.locale, {
                        timeZone: 'America/Toronto',
                        dateStyle: 'medium',
                      }).format(new Date(edited)),
                  ]
                : []),
            ],
          },
        ],
        columnGap: 18,
        margin: [0, 0, 0, 28],
      },
      {
        stack: [
          { text: copy.customer, style: 'section' },
          { text: details.customerName, bold: true },
          ...(details.customerAddress ? [details.customerAddress] : []),
          ...(details.servicePeriod
            ? [
                {
                  text: [{ text: copy.servicePeriod, bold: true }, ' · ' + details.servicePeriod],
                },
              ]
            : []),
        ],
        margin: [0, 0, 0, 20],
      },
      {
        layout: 'lightHorizontalLines',
        table: {
          headerRows: 1,
          keepWithHeaderRows: 1,
          widths: ['*', 52, ...(showRate ? [78] : []), 98],
          body: [
            headers.map((cell) =>
              typeof cell === 'string'
                ? { text: cell, style: 'tableHeader' }
                : { ...cell, style: 'tableHeader' },
            ),
            ...items,
          ],
        },
      },
      {
        layout: 'noBorders',
        table: { widths: ['*', 125], body: amounts },
        unbreakable: true,
        margin: [0, 13, 0, 20],
      },
      {
        stack: [
          { text: copy.payment, style: 'section' },
          details.paymentInstructions,
          ...(copy.taxes[invoice.input.taxTreatment]
            ? [
                {
                  text: copy.taxes[invoice.input.taxTreatment],
                  margin: [0, 6, 0, 0] as [number, number, number, number],
                },
              ]
            : []),
        ],
      },
    ],
  };

  const document = new PdfPrinter({ Roboto: roboto }).createPdfKitDocument(definition);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.once('error', reject);
    document.once('end', () => resolve(Buffer.concat(chunks)));
    document.end();
  });
}
