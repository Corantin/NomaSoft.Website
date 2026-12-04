import { NextRequest, NextResponse } from 'next/server';
import { hoursService } from '@/lib/crm/hours';
import { crmRecords } from '@/lib/crm/board-store';
import { work, editWork, unpaidMinutes } from '@/lib/crm/model';

async function hours(
  id: string | null,
  entry?: typeof work._output,
  previous?: typeof editWork._output.previous,
) {
  try {
    if (!(await crmRecords()).engagements.some((project) => project.id === id))
      return NextResponse.json({ error: 'Unknown project.' }, { status: 404 });
    const result = await hoursService(
      entry
        ? { action: previous ? 'editWork' : 'work', work: entry, previous }
        : { action: 'read' },
    );
    if (result.error === 'conflict')
      return NextResponse.json(
        {
          error:
            'This time entry changed. Cancel and reopen it to edit the latest version.',
        },
        { status: 409 },
      );
    if (result.error === 'not_found')
      return NextResponse.json(
        { error: 'Time entry no longer exists.' },
        { status: 404 },
      );
    const rows = result.work;
    if (!Array.isArray(rows)) throw Error();
    return NextResponse.json(
      rows.filter((row) => row.engagementId === id),
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json(
      { error: 'Could not reach the hours sheet. Try again.' },
      { status: 502 },
    );
  }
}
async function hoursSummary(includeUnpaid: boolean) {
  try {
    const [board, result] = await Promise.all([
      crmRecords(),
      hoursService({ action: 'read' }),
    ]);
    if (!Array.isArray(result.work)) throw Error();
    const totals = new Map<string, number>(board.engagements.map(({ id }) => [id, 0]));
    for (const row of result.work) {
      const total = totals.get(row?.engagementId);
      if (total !== undefined && Number.isSafeInteger(row.minutes) && row.minutes > 0)
        totals.set(row.engagementId, total + row.minutes);
    }
    const summary = includeUnpaid
      ? Object.fromEntries(
          board.engagements.map((project) => {
            const totalMinutes = totals.get(project.id) ?? 0;
            return [
              project.id,
              {
                totalMinutes,
                unpaidMinutes: unpaidMinutes(project, totalMinutes, board.payments),
              },
            ];
          }),
        )
      : Object.fromEntries(totals);
    return NextResponse.json(summary, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch {
    return NextResponse.json(
      { error: 'Could not load total logged hours. Try again.' },
      { status: 502 },
    );
  }
}
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  return params.get('summary') === '1'
    ? hoursSummary(params.get('includeUnpaid') === '1')
    : hours(params.get('project'));
}
export async function POST(req: NextRequest) {
  if (
    req.headers.get('x-nomasoft-crm') !== '1' ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  )
    return new Response(null, { status: 403 });
  const body = await req.json().catch(() => null);
  if (body?.action === 'editWork') {
    const parsed = editWork.safeParse(body);
    if (
      !parsed.success ||
      parsed.data.work.id !== parsed.data.previous.id ||
      parsed.data.work.engagementId !== parsed.data.previous.engagementId
    )
      return NextResponse.json({ error: 'Invalid time entry edit.' }, { status: 400 });
    return hours(parsed.data.work.engagementId, parsed.data.work, parsed.data.previous);
  }
  const parsed = work.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: 'Check the time entry.' }, { status: 400 });
  return hours(parsed.data.engagementId, parsed.data);
}
