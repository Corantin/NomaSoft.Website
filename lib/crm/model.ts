import { z } from 'zod/v4';

export const stages = [
  'New lead',
  'Meeting to schedule',
  'Proposal',
  'Ongoing',
  'Maintenance',
  'On ice',
  'Closed',
] as const;
export const models = [
  'Undecided',
  'Fixed installments',
  'Hourly',
  'Prepaid hours',
  'Maintenance retainer',
  'Exchange',
] as const;
const short = z.string().trim().max(180);
const required = short.min(1);
const note = z.string().trim().max(4000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const link = z.union([
  z.literal(''),
  z
    .string()
    .url()
    .max(1000)
    .regex(/^https:\/\//i),
]);
const id = z.string().uuid();
export const projectLink = z.object({
  id,
  label: required,
  url: z
    .string()
    .trim()
    .max(8192)
    .url()
    .regex(/^https?:\/\//i),
});
export const saveLink = z.object({
  action: z.literal('saveLink'),
  engagementId: id,
  link: projectLink,
  version: z.string().max(100),
});
export const removeLink = z.object({
  action: z.literal('removeLink'),
  engagementId: id,
  linkId: id,
  version: z.string().max(100),
});
export const customer = z.object({
  id,
  name: required,
  contact: short,
  email: z.union([z.literal(''), z.string().email().max(254)]),
});
export const engagement = z.object({
  id,
  customerId: id,
  title: required,
  stage: z.enum(stages),
  owner: short,
  due: z.union([date, z.literal('')]),
  model: z.enum(models),
  hourlyRateCents: z.number().int().positive().max(100000000).nullable().optional(),
  scope: note,
  terms: note,
  github: link,
  vercel: link,
});
export const payment = z.object({
  id,
  engagementId: id,
  date,
  cents: z.number().int().positive().max(10000000000),
  reference: short,
  invoiceId: id.optional(),
  invoiceRevision: z.union([z.literal(''), z.uuid()]).optional(),
});
export const edit = z.object({
  action: z.literal('save'),
  customer,
  engagement,
  version: z.string().max(100),
});
export const move = z.object({
  action: z.literal('move'),
  engagementId: id,
  stage: z.enum(stages),
  version: z.string().max(100),
});
export const receive = z.object({ action: z.literal('payment'), payment });
export const deletePayment = z.object({
  action: z.literal('deletePayment'),
  paymentId: id,
  engagementId: id,
  invoiceId: id.optional(),
});
export const charge = z.object({
  id,
  engagementId: id,
  label: required,
  due: z.union([date, z.literal('')]),
  cents: z.number().int().positive().max(10000000000),
  issued: z.boolean(),
});
export const timeMembers = ['Corantin', 'Kevin'] as const;
export function timeMember(name: string) {
  switch (name.trim().toLowerCase()) {
    case 'corantin':
      return 'Corantin';
    case 'kafan':
    case 'kev':
    case 'kevin':
      return 'Kevin';
    default:
      return '';
  }
}
const storedWork = z.object({
  id,
  engagementId: id,
  date,
  member: required,
  minutes: z.number().int().positive().max(1440),
  description: short,
});
export const work = storedWork.extend({ member: z.enum(timeMembers) });
export const editWork = z.object({
  action: z.literal('editWork'),
  work,
  previous: storedWork,
});
export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!remainder) return `${hours} h`;
  return hours ? `${hours} h ${remainder} min` : `${remainder} min`;
}
export function billsByTime(model: Engagement['model']) {
  return model === 'Hourly' || model === 'Prepaid hours';
}
export type TrackedHours = { id: string; engagementId: string; minutes: number };
export type ProjectHours = {
  totalMinutes: number;
  paidMinutes: number | null;
  unpaidMinutes: number | null;
  unpaidCents: number | null;
};
export function coveredMinutesByEntry(projectId: string, payments: readonly Payment[]) {
  const covered = new Map<string, number>();
  for (const payment of payments) {
    if (payment.engagementId !== projectId) continue;
    for (const entry of payment.coveredHours ?? []) {
      covered.set(entry.id, Math.max(covered.get(entry.id) ?? 0, entry.minutes));
    }
  }
  return covered;
}
export function projectHours(
  project: Engagement,
  entries: readonly TrackedHours[],
  payments: readonly Payment[],
): ProjectHours {
  const totalMinutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);
  const projectPayments = payments.filter(
    (payment) => payment.engagementId === project.id,
  );
  let paidMinutes: number | null = null;
  if (!billsByTime(project.model)) {
    return { totalMinutes, paidMinutes: null, unpaidMinutes: null, unpaidCents: null };
  }
  if (projectPayments.some((payment) => payment.coveredHours !== undefined)) {
    const covered = coveredMinutesByEntry(project.id, projectPayments);
    paidMinutes = entries.reduce(
      (sum, entry) => sum + Math.min(entry.minutes, covered.get(entry.id) ?? 0),
      0,
    );
  } else {
    // Older payments did not record which time entries they covered.
    const paidCents = projectPayments.reduce(
      (sum, payment) => sum + (payment.invoiceId ? 0 : payment.cents),
      0,
    );
    if (!paidCents || !totalMinutes) paidMinutes = 0;
    else if (project.hourlyRateCents)
      paidMinutes = Math.min(
        totalMinutes,
        Math.round((paidCents * 60) / project.hourlyRateCents),
      );
  }
  const unpaidMinutes = paidMinutes === null ? null : totalMinutes - paidMinutes;
  const rateCents = project.hourlyRateCents;
  const unpaidCents =
    unpaidMinutes === 0
      ? 0
      : unpaidMinutes !== null && rateCents
        ? Math.round((unpaidMinutes * rateCents) / 60)
        : null;
  return { totalMinutes, paidMinutes, unpaidMinutes, unpaidCents };
}
export function acceptsPayments(model: Engagement['model']) {
  return model !== 'Undecided' && model !== 'Exchange';
}
export const addCharge = z.object({ action: z.literal('charge'), charge });
export const addWork = z.object({ action: z.literal('work'), work });
export const issue = z.object({
  action: z.literal('issue'),
  chargeId: id,
  version: z.string().max(100),
});
export const command = z.discriminatedUnion('action', [
  edit,
  move,
  receive,
  deletePayment,
  addCharge,
  addWork,
  saveLink,
  removeLink,
  issue,
]);
export type Client = z.infer<typeof customer>;
export type ProjectLink = z.infer<typeof projectLink>;
export type Engagement = z.infer<typeof engagement> & { links?: ProjectLink[] };
export type Payment = z.infer<typeof payment> & {
  coveredHours?: Pick<TrackedHours, 'id' | 'minutes'>[];
};
export function projectPayments(payments: readonly Payment[], projectId: string) {
  return payments
    .filter(({ engagementId }) => engagementId === projectId)
    .sort((a, b) => b.date.localeCompare(a.date));
}
export function installmentTotals(
  charges: readonly z.infer<typeof charge>[],
  payments: readonly Payment[],
) {
  const totalCents = charges.reduce((total, charge) => total + charge.cents, 0);
  const paidCents = payments.reduce((total, payment) => total + payment.cents, 0);
  const issuedCents = charges.reduce(
    (total, charge) => total + (charge.issued ? charge.cents : 0),
    0,
  );
  return {
    totalCents,
    paidCents,
    remainingCents: Math.max(0, totalCents - paidCents),
    issuedBalanceCents: issuedCents - paidCents,
  };
}
export type Board = {
  installmentProgress?: Record<string, ReturnType<typeof installmentTotals>>;
  progress?: Record<string, { done: number; total: number; nextAction: string }>;
  customers: Client[];
  engagements: Engagement[];
  payments: Payment[];
  charges: z.infer<typeof charge>[];

  version: string;
};
