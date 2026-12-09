import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod/v4';
import {
  acceptsPayments,
  billsByTime,
  command,
  coveredMinutesByEntry,
  type Board,
  type Payment,
} from './model';
import { readTrackedHours } from './hours';
import { readInvoicePayments } from './billing-records';
import { projectTaskKey, redisCommand } from './redis';

type Records = Pick<
  Board,
  'customers' | 'engagements' | 'charges' | 'payments' | 'version'
> & { deletedPayments?: Payment[] };
type Change = Exclude<z.infer<typeof command>, { action: 'work' }>;
const key = 'nomasoft:crm:board:' + (process.env.VERCEL_ENV || process.env.NODE_ENV);
export class BoardConflict extends Error {}
export class InvalidRecord extends Error {}
export class InvalidBillingModel extends Error {}

async function snapshot(): Promise<string> {
  const existing = await redisCommand(['GET', key]);
  if (existing !== null) return existing;
  // Production has been migrated. A missing board must be recovered from backup.
  if (process.env.VERCEL_ENV === 'production')
    throw Error('Missing production CRM board');
  const raw = JSON.stringify({
    customers: [],
    engagements: [],
    charges: [],
    payments: [],
    version: randomUUID(),
  });
  if (await redisCommand(['SET', key, raw, 'NX'])) return raw;
  const winner = await redisCommand(['GET', key]);
  if (winner === null) throw Error('CRM initialization failed');
  return winner;
}
// An old board may still contain manually entered actions. Preserve each as a task
// before removing the field. Concurrent readers can safely repeat the migration.
const importAction = `
for _, raw in ipairs(redis.call('HVALS',KEYS[1])) do
  local task=cjson.decode(raw)
  if not task.done and task.title == ARGV[2] then return 0 end
end
return redis.call('HSETNX',KEYS[1],ARGV[1],ARGV[3])`;
async function migrateActions(raw: string, records: Records) {
  let migrated = false;
  for (const deal of records.engagements) {
    if (!('nextAction' in deal)) continue;
    const title = String(deal.nextAction || '').trim();
    if (title) {
      const task = {
        id: deal.id,
        title,
        due: deal.due,
        assignee: '',
        done: false,
        position: -1,
        revision: 1,
      };
      await redisCommand([
        'EVAL',
        importAction,
        1,
        projectTaskKey(deal.id),
        task.id,
        title,
        JSON.stringify(task),
      ]);
    }
    delete deal.nextAction;
    migrated = true;
  }
  if (migrated) {
    records.version = randomUUID();
    await redisCommand(['EVAL', compareAndSet, 1, key, raw, JSON.stringify(records)]);
  }
  return migrated;
}
function put<T extends { id: string }>(list: T[], row: T) {
  const index = list.findIndex((item) => item.id === row.id);
  if (index < 0) list.push(row);
  else list[index] = row;
}
async function change(
  records: Records,
  cmd: Change,
  loadHours: typeof readTrackedHours,
  linkedPayments: Payment[],
) {
  if ('version' in cmd && cmd.version !== records.version) throw new BoardConflict();
  const project = (id: string) => {
    const found = records.engagements.find((row) => row.id === id);
    if (!found) throw new InvalidRecord();
    return found;
  };
  switch (cmd.action) {
    case 'save': {
      if (cmd.customer.id !== cmd.engagement.customerId) throw new InvalidRecord();
      put(records.customers, cmd.customer);
      const current = records.engagements.find((row) => row.id === cmd.engagement.id);
      put(records.engagements, { ...current, ...cmd.engagement });
      break;
    }
    case 'saveLink': {
      const target = project(cmd.engagementId);
      put((target.links ??= []), cmd.link);
      break;
    }
    case 'removeLink': {
      const target = project(cmd.engagementId);
      target.links = (target.links ?? []).filter((link) => link.id !== cmd.linkId);
      break;
    }
    case 'move':
      project(cmd.engagementId).stage = cmd.stage;
      break;
    case 'issue': {
      const charge = records.charges.find((row) => row.id === cmd.chargeId);
      if (!charge) throw new InvalidRecord();
      if (!charge.issued && project(charge.engagementId).model !== 'Fixed installments')
        throw new InvalidBillingModel();
      charge.issued = true;
      break;
    }
    case 'charge':
      project(cmd.charge.engagementId);
      if (records.charges.some((row) => row.id === cmd.charge.id)) return false;
      if (project(cmd.charge.engagementId).model !== 'Fixed installments')
        throw new InvalidBillingModel();
      records.charges.push(cmd.charge);
      break;
    case 'payment': {
      const { id, model } = project(cmd.payment.engagementId);
      if (cmd.payment.invoiceId || linkedPayments.some(({ id }) => id === cmd.payment.id))
        throw new BoardConflict();
      if (
        records.payments.some((row) => row.id === cmd.payment.id) ||
        records.deletedPayments?.some((row) => row.id === cmd.payment.id)
      )
        return false;
      if (!acceptsPayments(model)) throw new InvalidBillingModel();
      const payment: Board['payments'][number] = { ...cmd.payment };
      if (billsByTime(model)) {
        const covered = coveredMinutesByEntry(id, [
          ...records.payments,
          ...linkedPayments,
        ]);
        payment.coveredHours = (await loadHours())
          .filter(
            (entry) =>
              entry.engagementId === id && entry.minutes > (covered.get(entry.id) ?? 0),
          )
          .map(({ id: entryId, minutes }) => ({ id: entryId, minutes }));
      }
      records.payments.push(payment);
      break;
    }
    case 'deletePayment': {
      if (cmd.invoiceId || linkedPayments.some(({ id }) => id === cmd.paymentId))
        throw new BoardConflict();
      const index = records.payments.findIndex(({ id }) => id === cmd.paymentId);
      if (index < 0) return false;
      const payment = records.payments[index];
      if (payment.engagementId !== cmd.engagementId) throw new InvalidRecord();
      records.payments.splice(index, 1);
      (records.deletedPayments ??= []).push(payment);
      break;
    }
  }
  records.version = randomUUID();
  return true;
}
const compareAndSet =
  "if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end redis.call('SET',KEYS[1],ARGV[2]) return 1";
export async function crmRecords(cmd?: Change): Promise<Omit<Records, 'deletedPayments'>> {
  let hours: ReturnType<typeof readTrackedHours> | undefined;
  const loadHours = () => (hours ??= readTrackedHours());
  for (let attempt = 0; attempt < 4; attempt++) {
    const [raw, linked] = await Promise.all([snapshot(), readInvoicePayments()]);
    const records: Records = JSON.parse(raw);
    if (await migrateActions(raw, records)) continue;
    if (
      !cmd ||
      !(await change(records, cmd, loadHours, linked)) ||
      (await redisCommand(['EVAL', compareAndSet, 1, key, raw, JSON.stringify(records)]))
    ) {
      const { deletedPayments, ...board } = records;
      return { ...board, payments: [...board.payments, ...linked] };
    }
  }
  throw new BoardConflict();
}
