import { NextRequest, NextResponse } from 'next/server';
import { command, installmentTotals, projectPayments } from '@/lib/crm/model';
import {
  BillingError,
  deleteInvoicePayment,
  recordInvoicePayment,
} from '@/lib/crm/billing-store';
import { HoursUnavailable } from '@/lib/crm/hours';
import { redisPipeline, projectTaskKey } from '@/lib/crm/redis';
import { taskProgress } from '@/lib/crm/task';
import {
  crmRecords,
  BoardConflict,
  InvalidBillingModel,
  InvalidRecord,
} from '@/lib/crm/board-store';
import { z } from 'zod/v4';

async function boardResponse(
  cmd?: Exclude<z.infer<typeof command>, { action: 'work' }>,
  billingActor?: () => Promise<string | null>,
) {
  try {
    let boardCommand = cmd;
    if (cmd?.action === 'payment' && cmd.payment.invoiceId) {
      await recordInvoicePayment(await billingActor?.(), cmd.payment);
      boardCommand = undefined;
    }
    if (cmd?.action === 'deletePayment' && cmd.invoiceId) {
      await deleteInvoicePayment(await billingActor?.(), cmd);
      boardCommand = undefined;
    }
    const board = { ...(await crmRecords(boardCommand)), progress: {} };
    try {
      const ids: string[] = board.engagements.map((e: { id: string }) => e.id);
      const lists = await redisPipeline(ids.map((id) => ['HVALS', projectTaskKey(id)]));
      board.progress = Object.fromEntries(
        ids.map((id, i) => [
          id,
          taskProgress(lists[i].map((row: string) => JSON.parse(row))),
        ]),
      );
    } catch {
      console.warn('[crm] Task counts unavailable');
    }
    const installmentProgress = Object.fromEntries(
      board.engagements
        .filter((project) => project.model === 'Fixed installments')
        .map(({ id }) => [
          id,
          installmentTotals(
            board.charges.filter((charge) => charge.engagementId === id),
            board.payments.filter((payment) => payment.engagementId === id),
          ),
        ]),
    );
    return NextResponse.json(
      { ...board, installmentProgress },
      {
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  } catch (error) {
    if (error instanceof BillingError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof BoardConflict)
      return NextResponse.json({ error: 'The board changed.' }, { status: 409 });
    if (error instanceof HoursUnavailable)
      return NextResponse.json(
        { error: 'Could not verify the hours covered by this payment. Try again.' },
        { status: 502 },
      );
    if (error instanceof InvalidBillingModel)
      return NextResponse.json(
        { error: 'This billing model does not support this operation.' },
        { status: 400 },
      );
    if (error instanceof InvalidRecord)
      return NextResponse.json(
        { error: 'Unknown project or billing record.' },
        { status: 400 },
      );
    return NextResponse.json(
      {
        error: 'The CRM board could not be reached.',
      },
      { status: 502 },
    );
  }
}

export async function GET() {
  return boardResponse();
}

export async function listPayments(project: string) {
  const board = await crmRecords();
  if (!board.engagements.some(({ id }) => id === project))
    throw new BillingError('Project not found.', 404);
  return projectPayments(board.payments, project);
}

export async function POST(
  req: NextRequest,
  billingActor?: () => Promise<string | null>,
) {
  // Cross-origin browser scripts cannot send this header without a successful CORS preflight.
  if (
    req.headers.get('x-nomasoft-crm') !== '1' ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  ) {
    return NextResponse.json(
      { error: 'Open the CRM on this website to save changes.' },
      { status: 403 },
    );
  }
  const data = command.safeParse(await req.json().catch(() => null));
  if (!data.success)
    return NextResponse.json(
      { error: 'Check the fields and enter valid dates, amounts, and HTTPS links.' },
      { status: 400 },
    );
  if (data.data.action === 'work')
    return NextResponse.json({ error: 'Reload the CRM to log hours.' }, { status: 409 });
  if (
    data.data.action === 'payment' &&
    !data.data.payment.invoiceId &&
    data.data.payment.invoiceRevision !== undefined
  )
    return NextResponse.json(
      { error: 'An invoice revision requires an invoice.' },
      { status: 400 },
    );
  return boardResponse(data.data, billingActor);
}
