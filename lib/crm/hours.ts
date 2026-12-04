import 'server-only';
import type { TrackedHours } from './model';

export class HoursUnavailable extends Error {}
export async function hoursService(payload: unknown) {
  const url = process.env.CRM_SHEETS_WEB_APP_URL;
  const secret = process.env.CRM_SHEETS_SECRET;
  if (!url || !secret) throw Error('Hours service unavailable');
  const response = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret, payload }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw Error('Hours service unavailable');
  return response.json();
}

export async function readTrackedHours(): Promise<
  (TrackedHours & { date?: string; member?: string; description?: string })[]
> {
  try {
    const { work } = await hoursService({ action: 'read' });
    if (!Array.isArray(work)) throw Error();
    return work.filter(
      (entry) =>
        typeof entry?.id === 'string' &&
        entry.id.length > 0 &&
        typeof entry.engagementId === 'string' &&
        Number.isSafeInteger(entry.minutes) &&
        entry.minutes > 0,
    );
  } catch {
    throw new HoursUnavailable();
  }
}
