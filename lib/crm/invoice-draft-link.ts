export function isInvoiceDraftId(id: string) {
  return /^[a-f0-9]{64}$/.test(id);
}

export function invoiceDraftPath(id: string) {
  return '/crm/invoice-drafts/' + id;
}

export function invoiceDraftLogin(value: string | string[] | null | undefined) {
  return typeof value === 'string' && isInvoiceDraftId(value)
    ? { query: '?invoiceDraft=' + value, destination: invoiceDraftPath(value) }
    : null;
}
