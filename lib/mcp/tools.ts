import { NextRequest } from 'next/server';
import { z } from 'zod/v4';
import { issuer } from '@/lib/mcp/oauth';
import { canManageBilling } from '@/lib/crm/identity';
import {
  applyAdvanceInput,
  confirmedInvoiceEmailInput,
  confirmedInvoiceInput,
  editInvoiceInput,
  invoiceDetails,
  saveInvoiceDraftInput,
  refundAdvanceInput,
  publishInvoiceInput,
  invoiceDocumentRevision,
  invoiceDeliveryInput,
  issuerId,
  saveIssuerInput,
} from '@/lib/crm/billing-model';
import {
  BillingError,
  applyAdvance,
  invoiceDeliveryView,
  listAdvances,
  getOpenInvoiceDraft,
  listInvoices,
  listIssuers,
  previewInvoice,
  refundAdvance,
  getBillingOverview,
  getInvoice,
  editInvoice,
  voidInvoice,
  getInvoiceDelivery,
  saveInvoiceDelivery,
  getInvoiceSources,
  getIssuerSettings,
  issueInvoice,
  saveIssuerSettings,
} from '@/lib/crm/billing-store';
import { publishInvoice, sendInvoiceEmail } from '@/lib/crm/invoice-email';
import * as board from '@/lib/crm/handlers/board';
import * as tasks from '@/lib/crm/handlers/tasks';
import * as hours from '@/lib/crm/handlers/hours';
import * as notes from '@/lib/crm/handlers/notes';
import {
  edit,
  editWork,
  move,
  receive,
  deletePayment,
  addCharge,
  issue,
  work,
  saveLink,
  removeLink,
} from '@/lib/crm/model';
import { projectTask, taskOrder } from '@/lib/crm/task';
import { maxNoteLength, maxNoteBytes } from '@/lib/crm/note';
const project = z.object({ project: z.string().uuid() });
const ctx = (project: string) => ({ params: { project } });
function request(path: string, body?: unknown) {
  return new NextRequest(issuer + '/api/crm' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-nomasoft-crm': '1',
      ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
}
function tool<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  readOnlyHint: boolean,
  run: (args: z.output<S>, actor: string) => Promise<Response>,
  availableTo: (actor: string) => boolean = () => true,
  openWorldHint = false,
) {
  return {
    definition: {
      name,
      description,
      inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-7' }),
      annotations: { readOnlyHint, openWorldHint },
    },
    availableTo,
    call: (args: unknown, actor: string) => run(schema.parse(args), actor),
  };
}
async function billingResult(operation: () => Promise<unknown>) {
  try {
    return Response.json(await operation(), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof BillingError)
      return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

const invoiceId = z.object({ invoiceId: z.uuid() });
const pagination = {
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
};
const billingFilters = z.object({
  project: z.uuid().optional(),
  issuer: issuerId.optional(),
  ...pagination,
});

function page<T>(items: T[], { offset, limit }: { offset: number; limit: number }) {
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}

function documentUrl(id: string) {
  return issuer + '/crm/billing/invoices/' + id;
}

function invoiceResult(invoice: NonNullable<Awaited<ReturnType<typeof getInvoice>>>) {
  return {
    ...invoice,
    details: invoiceDetails(invoice),
    delivery: invoiceDeliveryView(invoice),
    documentUrl: documentUrl(invoice.id),
  };
}

async function requiredInvoice(actor: string, id: string) {
  const invoice = await getInvoice(actor, id);
  if (!invoice) throw new BillingError('Invoice not found.', 404);
  return invoice;
}

const getIssuerTool = tool(
  'crm_get_issuer_settings',
  'Read a configured issuer profile and its current revision.',
  z.object({ issuer: issuerId }),
  true,
  ({ issuer }, actor) => billingResult(() => getIssuerSettings(actor, issuer)),
  canManageBilling,
);
const saveIssuerTool = tool(
  'crm_save_issuer_settings',
  'Save an issuer profile using its current revision. Use an empty revision only for a new profile.',
  saveIssuerInput,
  false,
  (input, actor) => billingResult(() => saveIssuerSettings(actor, input)),
  canManageBilling,
);
const getDeliveryTool = tool(
  'crm_get_invoice_delivery',
  'Read the balance, credit, payment status, checkout and customer link. Treat customer links as private.',
  invoiceId,
  true,
  ({ invoiceId }, actor) => billingResult(() => getInvoiceDelivery(actor, invoiceId)),
  canManageBilling,
);
function legacyTool<T extends { definition: { name: string } }>(entry: T, name: string) {
  return { ...entry, definition: { ...entry.definition, name } };
}

function draftUrls<T extends { previewPath: string; draftPath: string }>({
  previewPath,
  draftPath,
  ...data
}: T) {
  return { ...data, previewUrl: issuer + previewPath, draftUrl: issuer + draftPath };
}

const saveDraftTool = tool(
  'crm_save_invoice_draft',
  'Save an invoice draft and return its draft ID, editable CRM URL and printable preview URL. To edit, pass the draft ID and use the returned previewRevision as draftRevision. Selected hourly work is grouped into one development line. Pass customLines with descriptions and amounts for extra charges. Amounts use CAD cents and time uses minutes. Issuance requires separate confirmation.',
  saveInvoiceDraftInput,
  false,
  (input, actor) =>
    billingResult(async () => draftUrls(await previewInvoice(actor, input))),
  canManageBilling,
);

export const crmTools = [
  getIssuerTool,
  saveIssuerTool,
  getDeliveryTool,
  legacyTool(getIssuerTool, 'crm_invoice_issuer'),
  legacyTool(saveIssuerTool, 'crm_save_invoice_issuer'),
  legacyTool(getDeliveryTool, 'crm_invoice_delivery'),
  tool(
    'crm_list_issuers',
    'List issuer profiles and revisions.',
    z.object({}),
    true,
    (_args, actor) => billingResult(() => listIssuers(actor)),
    canManageBilling,
  ),
  tool(
    'crm_list_invoices',
    'List issued and void invoices with balances and document URLs. Filter by project, issuer or payment status.',
    billingFilters.extend({
      status: z.enum(['unpaid', 'partial', 'settled', 'void']).optional(),
    }),
    true,
    (args, actor) =>
      billingResult(async () =>
        page(
          (await listInvoices(actor, args)).map((invoice) => ({
            ...invoice,
            documentUrl: documentUrl(invoice.id),
          })),
          args,
        ),
      ),
    canManageBilling,
  ),
  tool(
    'crm_get_invoice',
    'Read an issued invoice, its original source links, current details, credits and payment status.',
    invoiceId,
    true,
    ({ invoiceId }, actor) =>
      billingResult(async () => invoiceResult(await requiredInvoice(actor, invoiceId))),
    canManageBilling,
  ),
  tool(
    'crm_get_invoice_document',
    'Get the stable, authenticated printable document URL. Use the document’s print action to save as PDF.',
    invoiceId,
    true,
    ({ invoiceId }, actor) =>
      billingResult(async () => {
        const invoice = await requiredInvoice(actor, invoiceId);
        return {
          id: invoice.id,
          number: invoice.number,
          documentUrl: documentUrl(invoice.id),
        };
      }),
    canManageBilling,
  ),
  tool(
    'crm_list_billable_items',
    'List available time entries or installments. Override an hourly item by supplying its ID and billed minutes in the preview.',
    project.extend(pagination),
    true,
    (args, actor) =>
      billingResult(async () => page(await getInvoiceSources(actor, args.project), args)),
    canManageBilling,
  ),
  tool(
    'crm_list_advances',
    'List advance invoices, settled credit, applications, refunds and remaining credit by project or issuer.',
    billingFilters.extend({ invoiceId: z.uuid().optional() }),
    true,
    (args, actor) =>
      billingResult(async () => page(await listAdvances(actor, args), args)),
    canManageBilling,
  ),
  tool(
    'crm_apply_advance',
    'Apply paid advance credit to an issued invoice for the same customer, project, and issuer. Use the current target delivery revision and reuse the request UUID on retry. Confirm the amount with the user first.',
    applyAdvanceInput,
    false,
    (input, actor) =>
      billingResult(async () => invoiceResult(await applyAdvance(actor, input))),
    canManageBilling,
  ),
  tool(
    'crm_refund_advance',
    'Record an already-completed refund against unused advance credit. Supply its payment reference, current delivery revision and a request UUID. Confirm with the user first.',
    refundAdvanceInput,
    false,
    (input, actor) => billingResult(() => refundAdvance(actor, input)),
    canManageBilling,
  ),
  saveDraftTool,
  legacyTool(saveDraftTool, 'crm_preview_invoice'),
  tool(
    'crm_get_invoice_draft',
    'Open a saved draft by ID, including its current revision, editable CRM URL and printable preview URL.',
    z.object({ draftId: z.string().regex(/^[a-f0-9]{64}$/) }),
    true,
    ({ draftId }, actor) =>
      billingResult(async () => {
        const draft = await getOpenInvoiceDraft(actor, draftId);
        if (!draft) throw new BillingError('Invoice draft not found.', 404);
        return draftUrls(draft);
      }),
    canManageBilling,
  ),
  tool(
    'crm_edit_invoice',
    'Revise an issued invoice’s descriptive details while preserving its number, amounts, dates and original issuance record.',
    editInvoiceInput,
    false,
    (input, actor) => billingResult(() => editInvoice(actor, input)),
    canManageBilling,
  ),
  tool(
    'crm_void_invoice',
    'Void a confirmed invoice and revoke its customer link while retaining it in invoice history.',
    invoiceDocumentRevision,
    false,
    (input, actor) => billingResult(() => voidInvoice(actor, input)),
    canManageBilling,
  ),

  tool(
    'crm_save_invoice_delivery',
    'Enable, update or disable the customer link for an issued invoice. Confirm the balance in CAD cents. An optional Interac or VoPay checkout must match that balance.',
    invoiceDeliveryInput,
    false,
    (input, actor) => billingResult(() => saveInvoiceDelivery(actor, input)),
    canManageBilling,
  ),
  tool(
    'crm_send_invoice_email',
    'Email an issued invoice as a PDF attachment with its NomaSoft customer link. Send only when the user authorizes this invoice and recipient. Reuse the request UUID on retry.',
    confirmedInvoiceEmailInput,
    false,
    (input, actor) =>
      billingResult(() => {
        if (input.recipient !== input.confirmedRecipient)
          throw new BillingError(
            'The confirmed recipient must match the invoice email recipient.',
          );
        return sendInvoiceEmail(actor, input);
      }),
    canManageBilling,
    true,
  ),

  tool(
    'crm_billing_overview',
    'Read eligible invoice projects, open drafts and issued invoice summaries.',
    z.object({}),
    true,
    (_args, actor) =>
      billingResult(async () => {
        const { drafts, ...overview } = await getBillingOverview(actor);
        return {
          ...overview,
          drafts: drafts.map(draftUrls),
        };
      }),
    canManageBilling,
  ),
  tool(
    'crm_invoice_sources',
    'Read work and milestones available to invoice for a project.',
    project,
    true,
    ({ project }, actor) => billingResult(() => getInvoiceSources(actor, project)),
    canManageBilling,
  ),
  tool(
    'crm_publish_invoice',
    'Issue a reviewed invoice draft and enable its customer link. Use the saved draft ID, reviewed preview revision, and a request UUID. Only publish after the user confirms. Supply confirmedRecipient only when the user also confirms sending the PDF to the email already saved on the draft. Report publication and email status separately. Reuse the same request UUID when retrying.',
    publishInvoiceInput,
    false,
    (input, actor) =>
      billingResult(async () => {
        const { invoice, email } = await publishInvoice(actor, input);
        return { invoice: invoiceResult(invoice), email };
      }),
    canManageBilling,
    true,
  ),
  tool(
    'crm_issue_invoice',
    'Issue an invoice from a selected issuer and reviewed work items. Set language to fr or en (French is the default). Optionally save a recipientEmail for later sending. Only issue after the user has confirmed the invoice. Reuse the request UUID on retry and provide the saved draft ID and reviewed preview revision.',
    confirmedInvoiceInput,
    false,
    (input, actor) =>
      billingResult(async () => invoiceResult(await issueInvoice(actor, input))),
    canManageBilling,
  ),
  tool(
    'crm_invoice',
    'Read an issued invoice snapshot by UUID.',
    z.object({ id: z.uuid() }),
    true,
    ({ id }, actor) =>
      billingResult(async () => {
        const invoice = await getInvoice(actor, id);
        if (!invoice) throw new BillingError('Invoice not found.', 404);
        return invoice;
      }),
    canManageBilling,
  ),
  tool(
    'crm_board',
    'Read all projects and customers, labeled project links with IDs and URLs, stages, next actions, task counts, installments, payments, fixed-installment totals and the current board version. Filter the result for board search or closed projects.',
    z.object({}),
    true,
    () => board.GET(),
  ),
  tool(
    'crm_save_project',
    'Create or edit a customer and project. Use UUIDs for new records and the latest board version. Hourly and prepaid projects can set hourlyRateCents in CAD cents per hour or clear it with null. Preserve other fields when editing.',
    edit.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'save' })),
  ),
  tool(
    'crm_save_project_link',
    'Add or edit a labeled HTTP or HTTPS project link. Use a new UUID to add, or the existing link ID to edit. Read crm_board for links and the current version.',
    saveLink.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'saveLink' })),
  ),
  tool(
    'crm_remove_project_link',
    'Remove a labeled project link using its ID and the current version from crm_board.',
    removeLink.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'removeLink' })),
  ),
  tool(
    'crm_move_project',
    'Move a card to a pipeline stage using the latest board version.',
    move.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'move' })),
  ),
  tool(
    'crm_add_installment',
    'Add an installment in CAD cents to a fixed-installment project. Use an empty due date for milestone-based installments without a calendar date. Reuse its UUID on retry.',
    addCharge.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'charge' })),
  ),
  tool(
    'crm_issue_installment',
    'Mark an installment issued on a fixed-installment project.',
    issue.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'issue' })),
  ),
  tool(
    'crm_list_payments',
    'List a project’s active payment records, newest first, including linked invoice IDs.',
    project.extend(pagination),
    true,
    (input) =>
      billingResult(async () => page(await board.listPayments(input.project), input)),
  ),
  tool(
    'crm_record_payment',
    'Record a payment in CAD cents. To apply it to an invoice, include its invoiceId and invoiceRevision from crm_list_invoices as returned in deliveryRevision. A full payment closes the balance, and a partial payment leaves the remainder due. Unlinked payments retain standard project time coverage. Reuse the same payment UUID on retry.',
    receive.omit({ action: true }),
    false,
    (a, actor) => board.POST(request('', { ...a, action: 'payment' }), async () => actor),
  ),
  tool(
    'crm_delete_payment',
    'Delete a CRM payment record after user confirmation. Use paymentId, engagementId, and the linked invoiceId if present from crm_list_payments. Deleting a linked payment restores its invoice balance and requires billing access. This operation does not send money or issue a refund.',
    deletePayment.omit({ action: true }).extend({ confirmed: z.literal(true) }),
    false,
    ({ confirmed, ...input }, actor) =>
      board.POST(request('', { ...input, action: 'deletePayment' }), async () => actor),
  ),
  tool(
    'crm_list_tasks',
    'Read ordered tasks and revisions for a project.',
    project,
    true,
    (a) => tasks.GET(request('/tasks'), ctx(a.project)),
  ),
  tool(
    'crm_save_task',
    'Create, edit, complete or reopen a task. Start a new UUID at revision zero.',
    project.extend({ task: projectTask }),
    false,
    (a) => tasks.POST(request('/tasks', a.task), ctx(a.project)),
  ),
  tool(
    'crm_reorder_tasks',
    'Set task priority using the full ordered list of IDs and revisions.',
    project.extend(taskOrder.shape),
    false,
    (a) => tasks.POST(request('/tasks', { order: a.order }), ctx(a.project)),
  ),
  tool(
    'crm_hours_summary',
    'Read total logged minutes by project ID across all team members, including projects with zero time. Set includeUnpaid to return totalMinutes, paidMinutes, unpaidMinutes, and unpaidCents (unpaid logged time valued at confirmed hourly rates, in CAD). Paid and unpaid minutes can be null when payment coverage is unknown or does not apply. Unpaid cents can also be null when the hourly rate is unknown.',
    z.object({ includeUnpaid: z.boolean().optional() }),
    true,
    ({ includeUnpaid }) =>
      hours.GET(
        request(includeUnpaid ? '/hours?summary=1&includeUnpaid=1' : '/hours?summary=1'),
      ),
  ),
  tool(
    'crm_list_hours',
    'Read project time entries from the hours sheet.',
    project,
    true,
    (a) => hours.GET(request('/hours?project=' + a.project)),
  ),
  tool(
    'crm_edit_hours',
    'Edit an existing time log in place. Supply the original row from crm_list_hours as previous and the updated row as work, preserving both IDs. When the user describes the work but omits a new description, write a concise, factual description from the conversation; do not invent work.',
    editWork.omit({ action: true }),
    false,
    (a) => hours.POST(request('/hours', { ...a, action: 'editWork' })),
  ),
  tool(
    'crm_log_hours',
    'Log time in minutes in the hours sheet. When the user omits the project or description, infer them from the current conversation and work context. Read crm_board to match the project to a real engagementId; use its title and scope to disambiguate. Describe only work actually discussed or performed, in a concise, factual phrase. Ask if multiple projects still fit or the work cannot be identified. Reuse the entry UUID on retry.',
    work,
    false,
    (a) => hours.POST(request('/hours', a)),
  ),
  tool(
    'crm_list_notes',
    'Read project notes, contact messages, links and attachment metadata.',
    project,
    true,
    (a) => notes.GET(request('/notes'), ctx(a.project)),
  ),
  tool(
    'crm_add_note',
    'Add a project note with links and optional base64 files (2 MiB total). Reuse the UUID on retry.',
    project.extend({
      id: z.string().uuid(),
      text: z.string().max(maxNoteLength),
      files: z
        .array(
          z.object({
            name: z.string().min(1).max(255),
            base64: z.base64().max(4 * Math.ceil(maxNoteBytes / 3)),
          }),
        )
        .max(10)
        .optional(),
    }),
    false,
    (a) => {
      const form = new FormData();
      form.set('id', a.id);
      form.set('text', a.text);
      for (const f of a.files ?? [])
        form.append(
          'files',
          new Blob([new Uint8Array(Buffer.from(f.base64, 'base64'))]),
          f.name,
        );
      return notes.POST(request('/notes', form), ctx(a.project));
    },
  ),
  tool(
    'crm_get_attachment',
    'Download a note attachment by zero-based index as base64.',
    project.extend({ note: z.string().uuid(), file: z.number().int().min(0).max(9) }),
    true,
    async (a) => {
      const res = await notes.GET(
        request('/notes?note=' + a.note + '&file=' + a.file),
        ctx(a.project),
      );
      if (!res.ok) return res;
      return Response.json({
        base64: Buffer.from(await res.arrayBuffer()).toString('base64'),
      });
    },
  ),
];
