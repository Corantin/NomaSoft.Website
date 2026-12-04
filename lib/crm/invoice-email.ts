import 'server-only';
import { invoiceDetails, invoiceEmailInput, type Invoice } from './billing-model';
import {
  BillingError,
  getInvoice,
  publicInvoiceUrl,
  saveInvoiceEmailReceipt,
} from './billing-store';

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        character
      ] ?? character,
  );
}

export function invoiceEmail(invoice: Invoice, url: string, balanceCents: number) {
  const french = invoiceDetails(invoice).language === 'fr';
  const locale = french ? 'fr-CA' : 'en-CA';
  const title = (french ? 'Facture ' : 'Invoice ') + invoice.number;
  const subject = title + ' · NomaSoft';
  const label = french ? 'Solde à payer' : 'Balance due';
  const due = french ? 'Échéance' : 'Due date';
  const button =
    balanceCents === 0
      ? french
        ? 'Consulter la facture'
        : 'View invoice'
      : french
        ? 'Consulter et payer la facture'
        : 'View and pay invoice';
  const intro = french
    ? 'Votre facture est disponible en ligne.'
    : 'Your invoice is available online.';
  const amount =
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: invoice.profile.currency,
    }).format(balanceCents / 100) +
    ' ' +
    invoice.profile.currency;
  const text = [
    title,
    invoice.profile.legalName,
    '',
    intro,
    label + ': ' + amount,
    due + ': ' + invoice.dueOn,
    '',
    button + ': ' + url,
  ].join('\n');
  const html = `<!doctype html><html lang="${locale}" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#0b0a11;color:#f5f4fb;font-family:Arial,Helvetica,sans-serif">
<table lang="${locale}" dir="ltr" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0b0a11"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px">
<tr><td style="padding:0 4px 18px;color:#fff;font-weight:800;font-size:20px">NomaSoft<span style="color:#a29bfe">.</span></td></tr>
<tr><td style="background:#17151f;border:1px solid #343044;border-top:4px solid #a29bfe;border-radius:16px;padding:28px 24px">
<p style="margin:0 0 8px;color:#c6bfff;font-size:15px">${escapeHtml(invoice.profile.legalName)}</p>
<h1 style="margin:0 0 12px;color:#fff;font-size:26px;line-height:1.25">${escapeHtml(title)}</h1>
<p style="margin:0;color:#cbc7d8;font-size:16px;line-height:1.6">${intro}</p>
<div style="margin:22px 0;padding:16px;background:#242033;border:1px solid #514876;border-radius:12px;color:#fff">
<div style="font-size:14px;color:#d9d3ec">${label}</div><div style="font-size:28px;font-weight:800;margin:3px 0">${escapeHtml(amount)}</div>
<div style="font-size:14px;color:#d9d3ec">${due} &middot; ${escapeHtml(invoice.dueOn)}</div>
</div>
<a href="${escapeHtml(url)}" style="display:inline-block;box-sizing:border-box;min-height:44px;padding:12px 18px;border-radius:9px;background:#a29bfe;color:#171123;text-decoration:none;font-size:16px;font-weight:700;line-height:20px">${button}</a>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}

export async function sendInvoiceEmail(actor: unknown, input: unknown) {
  const { invoiceId, revision, recipient, requestId } = invoiceEmailInput.parse(input);
  const invoice = await getInvoice(actor, invoiceId);
  if (!invoice) throw new BillingError('Invoice not found.', 404);
  const prior = invoice.emailReceipts?.find((receipt) => receipt.requestId === requestId);
  if (prior) {
    if (prior.recipient !== recipient || prior.deliveryRevision !== revision)
      throw new BillingError('This email request was already used.', 409);
    return { id: prior.id, recipient: prior.recipient, acceptedAt: prior.acceptedAt };
  }
  const url = publicInvoiceUrl(invoice);
  if (!url || !invoice.delivery || invoice.delivery.revision !== revision)
    throw new BillingError(
      'Save or reload the customer payment link before sending.',
      409,
    );
  const apiKey = process.env.RESEND_API_KEY;
  const sender = process.env.RESEND_FROM_EMAIL || 'notifications@nomasoft.dev';
  if (!apiKey) throw new BillingError('Invoice email is not configured.', 503);
  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'invoice/' + invoice.id + '/' + requestId,
      },
      body: JSON.stringify({
        from: sender.includes('<') ? sender : 'NomaSoft <' + sender + '>',
        to: [recipient],
        reply_to: invoice.profile.billingEmail,
        ...invoiceEmail(invoice, url, invoice.delivery.balanceCents),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new BillingError(
      'Email delivery could not be confirmed. Retry the same send.',
      502,
    );
  }
  if (!response.ok)
    throw new BillingError(
      response.status === 409
        ? 'This send is pending or its details changed. Retry with the same details.'
        : 'The email provider rejected this send. Verify the recipient or try again.',
      502,
    );
  const result = await response.json();
  if (typeof result.id !== 'string')
    throw new BillingError(
      'Email delivery could not be confirmed. Retry the same send.',
      502,
    );
  const receipt = await saveInvoiceEmailReceipt(actor, invoiceId, {
    id: result.id,
    recipient,
    requestId,
    deliveryRevision: revision,
    acceptedAt: new Date().toISOString(),
  });
  return { id: receipt.id, recipient: receipt.recipient, acceptedAt: receipt.acceptedAt };
}
