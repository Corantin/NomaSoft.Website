export function isInvoiceDraftId(id: string) {
  return /^[a-f0-9]{64}$/.test(id);
}

export function invoiceDraftPath(id: string) {
  return '/crm/invoice-drafts/' + id;
}

export function invoiceDraftEditPath(id: string) {
  return invoiceDraftPath(id) + '?edit=1';
}

export function invoiceDraftBuilderPath(id: string) {
  return '/crm/billing?draft=' + id;
}

export function invoiceDraftLogin(
  value: string | string[] | null | undefined,
  edit = false,
) {
  return typeof value === 'string' && isInvoiceDraftId(value)
    ? {
        query: '?invoiceDraft=' + value + (edit ? '&invoiceDraftEdit=1' : ''),
        destination: edit ? invoiceDraftEditPath(value) : invoiceDraftPath(value),
      }
    : null;
}
