'use client';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  CalendarDays,
  Clock,
  DollarSign,
  Hourglass,
  Wallet,
  ListChecks,
  GripVertical,
  Globe,
  Github,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import CrmNavigation from './navigation';
import ProjectTasks from './project-tasks';
import ProjectLinks from './project-links';
import ProjectNotes from './project-notes';
import ProjectInvoices, { useProjectInvoices } from './project-invoices';
import ProjectPaymentForm from './project-payment-form';
import AgreementLedger from './agreement-ledger';
import { supportsInvoice } from '@/lib/crm/billing-model';
import {
  models,
  acceptsPayments,
  billsByTime,
  type ProjectHours,
  formatDuration,
  projectPayments,
  stages,
  type Board,
  type Client,
  type Engagement,
} from '@/lib/crm/model';

const stageDescriptions: Record<Engagement['stage'], string> = {
  'New lead':
    'A potential project has been identified. The next step is an initial conversation.',
  'Meeting to schedule':
    'A conversation is needed to discuss the project. A meeting time still needs to be agreed.',
  Proposal: 'Scope and pricing are being prepared or reviewed with the client.',
  Ongoing: 'The project is active and delivery work is underway.',
  Maintenance:
    'The main delivery is complete. Support, fixes, or routine updates continue.',
  'On ice': 'Work or discussions are paused and may resume later.',
  Closed:
    'The project has ended, either after delivery or because the opportunity did not proceed.',
};
const boardStages = [
  'New lead',
  'On ice',
  ...stages.filter((stage) => stage !== 'New lead' && stage !== 'On ice'),
] as const;
const partners = ['Corantin', 'Kafan'];
const sharedTeam = partners.join(' & ');
const money = (cents: number, compact = false) =>
  new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: compact && cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="crm-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function formValues(form: HTMLFormElement) {
  return JSON.stringify(
    Array.from(form.elements).flatMap((field) => {
      if (field instanceof HTMLInputElement)
        return [
          field.type === 'checkbox' || field.type === 'radio'
            ? String(field.checked)
            : field.value,
        ];
      if (field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)
        return [field.value];
      return [];
    }),
  );
}
function Drawer({
  title,
  pending = false,
  onClose,
  children,
}: {
  title: string;
  pending?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const originals = useRef(new WeakMap<HTMLFormElement, string>());
  function hasPendingChanges() {
    const dialog = ref.current;
    return (
      pending ||
      !!dialog?.querySelector('[data-saving="true"]') ||
      Array.from(dialog?.querySelectorAll('form') ?? []).some(
        (form) =>
          originals.current.has(form) && originals.current.get(form) !== formValues(form),
      )
    );
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="crm-drawer"
      aria-label={title}
      onFocusCapture={(e) => {
        const form = e.target.closest('form');
        if (form && !originals.current.has(form))
          originals.current.set(form, formValues(form));
      }}
      onChangeCapture={(e) => {
        const form = (e.target as HTMLElement).closest('form');
        if (form && !originals.current.has(form)) originals.current.set(form, 'changed');
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (
          e.target === ref.current &&
          e.clientX < ref.current.getBoundingClientRect().left &&
          !hasPendingChanges()
        )
          onClose();
      }}
    >
      <header>
        <span>{title}</span>
        <button aria-label="Close panel" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
type Draft = { client: Client; deal: Engagement; version: string };
function mergeFields<T extends Client | Engagement>(
  draft: T,
  before: T | undefined,
  latest: T | undefined,
) {
  if (!latest || !before) return draft;
  const merged = { ...latest };
  for (const key of Object.keys(draft) as (keyof T)[]) {
    if (draft[key] !== before[key]) merged[key] = draft[key];
  }
  return merged;
}
function refreshDraft(draft: Draft | null, before: Board, latest: Board): Draft | null {
  if (!draft) return null;
  const oldClient = before.customers.find((c) => c.id === draft.client.id);
  const newClient = latest.customers.find((c) => c.id === draft.client.id);
  const oldDeal = before.engagements.find((d) => d.id === draft.deal.id);
  const newDeal = latest.engagements.find((d) => d.id === draft.deal.id);
  if ((oldClient && !newClient) || (oldDeal && !newDeal)) return null;
  return {
    client: mergeFields(draft.client, oldClient, newClient),
    deal: mergeFields(draft.deal, oldDeal, newDeal),
    version: latest.version,
  };
}
function blank(stage: Engagement['stage'] = 'New lead'): Draft {
  const id = crypto.randomUUID();
  return {
    version: '',
    client: { id, name: '', contact: '', email: '' },
    deal: {
      id: crypto.randomUUID(),
      customerId: id,
      title: '',
      stage,
      owner: '',
      due: '',
      model: 'Undecided',
      scope: '',
      terms: '',
      github: '',
      vercel: '',
    },
  };
}
export default function Workspace({ currentMember, billingAccess = false }: { currentMember: string; billingAccess?: boolean }) {
  const [board, setBoard] = useState<Board | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(''),
    [closed, setClosed] = useState(false);
  const [active, setActive] = useState(''),
    [draft, setDraft] = useState<Draft | null>(null),
    [pay, setPay] = useState('');
  const projectInvoices = useProjectInvoices(billingAccess ? active : '', board?.payments.length ?? 0, pay);
  const [logTimeProject, setLogTimeProject] = useState('');
  useEffect(() => {
    const syncUrl = () => {
      const projectId = new URL(window.location.href).searchParams.get('logTime') || '';
      setLogTimeProject(projectId);
      if (projectId) setActive(projectId);
    };
    syncUrl();
    window.addEventListener('popstate', syncUrl);
    return () => window.removeEventListener('popstate', syncUrl);
  }, []);
  const setLogTimeUrl = useCallback((projectId: string) => {
    const url = new URL(window.location.href);
    if (projectId) url.searchParams.set('logTime', projectId);
    else url.searchParams.delete('logTime');
    if (url.href !== window.location.href)
      window.history[projectId ? 'pushState' : 'replaceState'](
        window.history.state,
        '',
        url,
      );
    setLogTimeProject(projectId);
  }, []);
  const [stageTip, setStageTip] = useState<Engagement['stage'] | null>(null);
  const [openLinkForm, setOpenLinkForm] = useState(false);
  const [dragged, setDragged] = useState('');
  const [target, setTarget] = useState('');
  const [move, setMove] = useState<Draft | null>(null);
  function beginMove(id: string) {
    const deal = deals.find((d) => d.id === id);
    const customer = clients.find((c) => c.id === deal?.customerId);
    if (!board || !deal || !customer || busy) return;
    setError('');
    setMove({
      client: customer,
      version: board.version,
      deal: { ...deal },
    });
  }
  const updateProgress = useCallback(
    (id: string, progress: { done: number; total: number; nextAction: string }) => {
      setBoard(
        (current) =>
          current && { ...current, progress: { ...current.progress, [id]: progress } },
      );
    },
    [],
  );
  const [hours, setHours] = useState<Record<string, ProjectHours> | null>(null);
  const [hoursRevision, setHoursRevision] = useState(0);
  const refreshHours = useCallback(
    () => setHoursRevision((revision) => revision + 1),
    [],
  );
  useEffect(() => {
    if (!hoursRevision) return;
    const controller = new AbortController();
    async function loadTotals() {
      try {
        const response = await fetch('/api/crm/hours?summary=1&includeUnpaid=1', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) return;
        const totals = await response.json();
        if (!controller.signal.aborted) setHours(totals);
      } catch {
        // Keep the last successfully loaded totals if the sheet is unavailable.
      }
    }
    void loadTotals();
    return () => controller.abort();
  }, [hoursRevision]);
  const saving = useRef(false);
  const lastSnapshot = useRef<Board | null>(null);
  const request = useCallback(async (body?: unknown) => {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const send = (payload?: unknown) =>
        fetch('/api/crm', {
          method: payload ? 'POST' : 'GET',
          cache: 'no-store',
          headers: payload
            ? { 'Content-Type': 'application/json', 'x-nomasoft-crm': '1' }
            : undefined,
          body: payload ? JSON.stringify(payload) : undefined,
        });
      async function sendWithSession(payload?: unknown) {
        const response = await send(payload);
        if (response.status !== 401) return response;
        const renewed = await fetch('/api/crm/renew', {
          method: 'POST',
          headers: { 'x-nomasoft-crm': '1' },
        });
        if (renewed.status === 401) {
          window.location.replace('/crm/login');
          throw Error('Sign in to continue.');
        }
        if (!renewed.ok) throw Error('Could not renew your session. Try again.');
        return send(payload);
      }
      let res = await sendWithSession(body);
      const action = (body as { action?: string } | undefined)?.action;
      const conflict = !!body && res.status === 409;
      const paymentChange = action === 'payment' || action === 'deletePayment';
      const paymentError = conflict && paymentChange
        ? (await res.json().catch(() => null))?.error
        : undefined;
      if (conflict) res = await sendWithSession();
      const data = await res.json();
      if (!res.ok) throw Error(data.error || 'Unable to open the board.');
      const board = lastSnapshot.current;
      lastSnapshot.current = data;
      setBoard(data);
      if (!body || conflict || paymentChange || action === 'save') refreshHours();
      if (conflict && board) {
        setDraft((current) => refreshDraft(current, board, data));
        setMove((current) => refreshDraft(current, board, data));
        setError(paymentError || 'Board refreshed. Review the latest details before saving.');
        return false;
      }
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the board.');
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, [refreshHours]);
  useEffect(() => {
    void request();
  }, [request]);
  const deals = board?.engagements || [],
    clients = board?.customers || [],
    payments = board?.payments || [];
  const selected = deals.find((d) => d.id === active),
    client = clients.find((c) => c.id === selected?.customerId);
  const selectedPayments = selected ? projectPayments(payments, selected.id) : [];
  useEffect(() => {
    if (
      board &&
      logTimeProject &&
      !board.engagements.some((d) => d.id === logTimeProject)
    ) {
      setLogTimeUrl('');
      setActive('');
      setError('The project in this time link was not found.');
    }
  }, [board, logTimeProject, setLogTimeUrl]);
  const visible = deals.filter((d) =>
    [
      d.title,
      clients.find((c) => c.id === d.customerId)?.name,
      board?.progress?.[d.id]?.nextAction,
    ]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const open = deals.filter((d) => d.stage !== 'Closed');
  const openIds = new Set(open.map(({ id }) => id));
  const openHours = open.reduce(
    (totals, project) => {
      const summary = hours?.[project.id];
      totals.logged += summary?.totalMinutes ?? 0;
      totals.unpaid += summary?.unpaidMinutes ?? 0;
      if (summary?.unpaidMinutes === null && billsByTime(project.model))
        totals.hasUnknownUnpaid = true;
      totals.unpaidCents += summary?.unpaidCents ?? 0;
      if (summary?.unpaidCents == null && billsByTime(project.model))
        totals.hasUnknownUnpaidCents = true;
      return totals;
    },
    {
      logged: 0,
      unpaid: 0,
      hasUnknownUnpaid: false,
      unpaidCents: 0,
      hasUnknownUnpaidCents: false,
    },
  );
  const received = payments.reduce(
    (sum, payment) => sum + (openIds.has(payment.engagementId) ? payment.cents : 0),
    0,
  );
  const taskTotals = open.reduce(
    (totals, project) => {
      totals.done += board?.progress?.[project.id]?.done ?? 0;
      totals.total += board?.progress?.[project.id]?.total ?? 0;
      return totals;
    },
    { done: 0, total: 0 },
  );
  const insights = [
    {
      label: 'Time logged',
      value: hours ? formatDuration(openHours.logged) : '—',
      Icon: Clock,
      tone: 'lavender',
    },
    {
      label: 'Unpaid time',
      value:
        hours && (!openHours.hasUnknownUnpaid || openHours.unpaid)
          ? (openHours.hasUnknownUnpaid ? '≥ ' : '') + formatDuration(openHours.unpaid)
          : '—',
      title: openHours.hasUnknownUnpaid
        ? 'Some older payments have unknown hour coverage'
        : undefined,
      Icon: Hourglass,
      tone: 'peach',
    },
    {
      label: 'Unpaid $',
      value:
        hours && (!openHours.hasUnknownUnpaidCents || openHours.unpaidCents)
          ? (openHours.hasUnknownUnpaidCents ? '≥ ' : '') + money(openHours.unpaidCents)
          : '—',
      title: openHours.hasUnknownUnpaidCents
        ? 'Value of unpaid logged time. Some projects are missing a confirmed rate or payment coverage.'
        : 'Unpaid logged time valued at confirmed hourly rates, in CAD.',
      Icon: DollarSign,
      tone: 'peach',
    },
    { label: 'Payments received', value: money(received), Icon: Wallet, tone: 'mint' },
    {
      label: 'Tasks done',
      value: open.every(({ id }) => board?.progress?.[id])
        ? `${taskTotals.done}/${taskTotals.total}`
        : '—',
      Icon: ListChecks,
      tone: 'blue',
    },
  ];
  function close() {
    if (busy) return;
    if (logTimeProject) setLogTimeUrl('');
    setActive('');
    setOpenLinkForm(false);
    setDraft(null);
    setPay('');
    setError('');
  }
  function add(stage?: Engagement['stage']) {
    if (!board) return;
    const d = blank(stage);
    setActive('');
    setDraft({ ...d, version: board.version });
    setError('');
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (
      await request({
        action: 'save',
        customer: draft.client,
        engagement: draft.deal,
        version: draft.version,
      })
    ) {
      setActive(draft.deal.id);
      setDraft(null);
    }
  }
  function updateDeal(key: keyof Engagement, value: string) {
    setDraft((d) => d && { ...d, deal: { ...d.deal, [key]: value } });
  }
  function updateClient(key: keyof Client, value: string) {
    setDraft((d) => d && { ...d, client: { ...d.client, [key]: value } });
  }
  const warning = error && (
    <p role="alert" className="crm-warning">
      {error}
    </p>
  );
  return (
    <main className="crm">
      <CrmNavigation billingAccess={billingAccess} />
      <div className="crm-main">
        <div className="crm-title">
          <div>
            <h1>Project pipeline</h1>
            {board && (
              <p>
                {open.length} open project{open.length === 1 ? '' : 's'}
                {deals.length > open.length && (
                  <>
                    {' '}
                    <span aria-hidden="true">·</span> {deals.length - open.length} closed
                  </>
                )}
              </p>
            )}
          </div>
          {board && (
            <dl className="crm-insights" aria-label="Open project totals">
              {insights.map(({ label, value, Icon, tone, title }) => (
                <div className="crm-insight" data-tone={tone} key={label} title={title}>
                  <dt>
                    <span className="crm-insight-icon">
                      <Icon size={16} aria-hidden="true" />
                    </span>
                    <span>{label}</span>
                  </dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <button className="crm-primary" disabled={!board || busy} onClick={() => add()}>
            <Plus size={17} /> Add project
          </button>
        </div>
        <div className="crm-tools">
          <label className="crm-search">
            <Search size={16} aria-hidden="true" />
            <input
              aria-label="Search projects"
              placeholder="Search projects…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={closed}
              onChange={(e) => setClosed(e.target.checked)}
            />{' '}
            Show closed
          </label>
          <button
            title="Refresh board"
            aria-label="Refresh board"
            disabled={busy}
            onClick={() => request()}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        {!draft && !selected && warning}
        {!board ? (
          <p className="crm-status">
            {busy ? 'Loading project board…' : 'Board unavailable'}
          </p>
        ) : (
          <div className="crm-board">
            {boardStages
              .filter((s) => closed || s !== 'Closed')
              .map((stage) => {
                const cards = visible
                  .filter((d) => d.stage === stage)
                  .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
                return (
                  <section
                    key={stage}
                    data-stage={stage}
                    className={'crm-lane' + (target === stage ? ' crm-drop-target' : '')}
                    onDragOver={(e) => {
                      if (dragged) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setTarget(stage);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const deal = deals.find((d) => d.id === dragged);
                      setDragged('');
                      setTarget('');
                      if (!deal || deal.stage === stage || busy) return;
                      void request({
                        action: 'move',
                        engagementId: deal.id,
                        stage,
                        version: board.version,
                      });
                    }}
                  >
                    <h2>
                      <span className="crm-stage-dot" aria-hidden="true" />
                      <span
                        className="crm-stage-help"
                        onMouseEnter={() => setStageTip(stage)}
                        onMouseLeave={() => setStageTip(null)}
                      >
                        <button
                          type="button"
                          className="crm-stage-label"
                          aria-describedby={
                            stageTip === stage
                              ? 'stage-tip-' + stages.indexOf(stage)
                              : undefined
                          }
                          onFocus={() => setStageTip(stage)}
                          onBlur={() => setStageTip(null)}
                          onClick={() => setStageTip(stage)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setStageTip(null);
                          }}
                        >
                          {stage}
                        </button>
                        {stageTip === stage && (
                          <span
                            role="tooltip"
                            id={'stage-tip-' + stages.indexOf(stage)}
                            className="crm-stage-tooltip"
                          >
                            {stageDescriptions[stage]}
                          </span>
                        )}
                      </span>
                      <small>{cards.length}</small>
                      {!!cards.length && (
                        <button
                          aria-label={'Add project in ' + stage}
                          disabled={busy}
                          onClick={() => add(stage)}
                        >
                          <Plus size={16} aria-hidden="true" />
                        </button>
                      )}
                    </h2>
                    {cards.map((d) => {
                      const name =
                        clients.find((c) => c.id === d.customerId)?.name ||
                        'Unknown project client';
                      const progress = board.progress?.[d.id];
                      const installments = board.installmentProgress?.[d.id];
                      const minutes = hours?.[d.id]?.totalMinutes ?? null;
                      const unpaid = hours?.[d.id]?.unpaidMinutes ?? null;
                      return (
                        <article
                          className="crm-card"
                          key={d.id}
                          draggable={!busy}
                          onDragStart={(e) => {
                            setDragged(d.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', d.id);
                          }}
                          onDragEnd={() => {
                            setDragged('');
                            setTarget('');
                          }}
                        >
                          <button
                            className="crm-open-card"
                            onClick={() => {
                              setOpenLinkForm(false);
                              setActive(d.id);
                              setError('');
                            }}
                          >
                            <strong>{d.title}</strong>
                            <span className="crm-card-client">{name}</span>
                            {(!!progress?.total ||
                              minutes !== null ||
                              !!installments?.totalCents) && (
                              <span className="crm-card-metrics">
                                {!!progress?.total && (
                                  <span
                                    className="crm-task-progress"
                                    aria-label={`${progress.done} of ${progress.total} tasks complete`}
                                    title="Tasks completed"
                                  >
                                    <ListChecks size={14} aria-hidden="true" />
                                    {progress.done}/{progress.total}
                                  </span>
                                )}
                                {minutes !== null && billsByTime(d.model) && (
                                  <span
                                    className="crm-hours-unpaid"
                                    data-outstanding={unpaid !== null && unpaid > 0}
                                    title={
                                      unpaid === null
                                        ? 'Coverage is unknown for older payments'
                                        : 'Logged time outstanding after recorded payments'
                                    }
                                  >
                                    {unpaid === null
                                      ? 'Unpaid time unknown'
                                      : formatDuration(unpaid) + ' unpaid'}
                                  </span>
                                )}
                                {!!installments?.totalCents && (
                                  <span
                                    className="crm-installment-progress"
                                    title={
                                      money(installments.remainingCents, true) + ' remaining'
                                    }
                                  >
                                    <Wallet size={14} aria-hidden="true" />
                                    <span className="sr-only">
                                      Paid versus scheduled installments{' '}
                                    </span>
                                    {money(installments.paidCents, true)} /{' '}
                                    {money(installments.totalCents, true)}
                                  </span>
                                )}
                                {minutes !== null && (
                                  <span
                                    className="crm-hours-total"
                                    title="Total logged time"
                                  >
                                    <Clock size={14} aria-hidden="true" />
                                    {formatDuration(minutes)} Total
                                  </span>
                                )}
                              </span>
                            )}
                            {progress?.nextAction && (
                              <span className="crm-next">
                                <ArrowRight size={13} />
                                {progress?.nextAction}
                              </span>
                            )}
                            {(d.owner || d.due) && (
                              <span className="crm-card-foot">
                                {d.owner && <span>{d.owner}</span>}
                                {d.due && (
                                  <span>
                                    <CalendarDays size={12} />
                                    {d.due}
                                  </span>
                                )}
                              </span>
                            )}
                          </button>
                          <div className="crm-card-links">
                            <button
                              type="button"
                              className="crm-card-add-link"
                              disabled={busy}
                              aria-label={'Add link to ' + d.title}
                              onClick={() => {
                                setOpenLinkForm(true);
                                setActive(d.id);
                                setError('');
                              }}
                            >
                              <Plus size={14} aria-hidden="true" /> Add link
                            </button>
                            {(['vercel', 'github'] as const)
                              .filter((key) => /^https:\/\//i.test(d[key]))
                              .map((key) => {
                                const Icon = key === 'github' ? Github : Globe;
                                const label =
                                  key === 'github' ? 'GitHub repository' : 'Website';
                                return (
                                  <a
                                    key={key}
                                    href={d[key]}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    draggable={false}
                                    aria-label={d.title + ' ' + label}
                                    title={label}
                                  >
                                    <Icon size={16} aria-hidden="true" />
                                  </a>
                                );
                              })}
                          </div>
                          <button
                            type="button"
                            className="crm-move-handle"
                            title="Move project"
                            aria-label={'Move ' + d.title}
                            onClick={() => beginMove(d.id)}
                          >
                            <GripVertical size={17} />
                          </button>
                        </article>
                      );
                    })}
                    {!cards.length && (
                      <button
                        aria-label={'Add project in ' + stage}
                        disabled={busy}
                        className="crm-empty"
                        onClick={() => add(stage)}
                      >
                        <Plus size={14} aria-hidden="true" /> Add project
                      </button>
                    )}
                  </section>
                );
              })}
          </div>
        )}
      </div>
      {move && (
        <Drawer
          title="Move project"
          pending={
            busy || deals.find((d) => d.id === move.deal.id)?.stage !== move.deal.stage
          }
          onClose={() => {
            if (!busy) {
              setMove(null);
              setError('');
            }
          }}
        >
          <form
            className="crm-content"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await request({
                  action: 'save',
                  customer: move.client,
                  engagement: move.deal,
                  version: move.version,
                })
              ) {
                setMove(null);
                if (move.deal.stage === 'Closed') setClosed(true);
              }
            }}
          >
            <h2>{move.deal.title}</h2>
            <Field label="Move to stage">
              <select
                value={move.deal.stage}
                onChange={(e) =>
                  setMove({
                    ...move,
                    deal: { ...move.deal, stage: e.target.value as Engagement['stage'] },
                  })
                }
              >
                {stages.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field
              label={move.deal.stage === 'On ice' ? 'Revisit date' : 'Follow-up date'}
            >
              <input
                type="date"
                value={move.deal.due}
                onChange={(e) =>
                  setMove({ ...move, deal: { ...move.deal, due: e.target.value } })
                }
              />
            </Field>
            {warning}
            <button
              className="crm-primary"
              disabled={
                busy ||
                deals.find((d) => d.id === move.deal.id)?.stage === move.deal.stage
              }
            >
              Confirm move
            </button>
          </form>
        </Drawer>
      )}
      {draft && (
        <Drawer
          title={
            deals.some((d) => d.id === draft.deal.id) ? 'Edit project' : 'Add project'
          }
          onClose={close}
        >
          <form onSubmit={save} className="crm-content">
            <h2>
              {deals.some((d) => d.id === draft.deal.id)
                ? 'Edit project client'
                : 'Project client'}
            </h2>
            {!deals.some((d) => d.id === draft.deal.id) && clients.length > 0 && (
              <Field label="Project client">
                <select
                  value={
                    clients.some((c) => c.id === draft.client.id) ? draft.client.id : ''
                  }
                  onChange={(e) => {
                    const c =
                      clients.find((item) => item.id === e.target.value) ||
                      blank().client;
                    setDraft({
                      ...draft,
                      client: c,
                      deal: { ...draft.deal, customerId: c.id },
                    });
                  }}
                >
                  <option value="">Create a new client</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Client name">
              <input
                required
                maxLength={180}
                value={draft.client.name}
                onChange={(e) => updateClient('name', e.target.value)}
              />
            </Field>
            <div className="crm-pair">
              <Field label="Contact name">
                <input
                  value={draft.client.contact}
                  onChange={(e) => updateClient('contact', e.target.value)}
                />
              </Field>
              <Field label="Email">
                <input
                  type="email"
                  value={draft.client.email}
                  onChange={(e) => updateClient('email', e.target.value)}
                />
              </Field>
            </div>
            <h3>Project</h3>
            <Field label="Project title">
              <input
                required
                value={draft.deal.title}
                onChange={(e) => updateDeal('title', e.target.value)}
              />
            </Field>
            <div className="crm-pair">
              <Field label="Stage">
                <select
                  value={draft.deal.stage}
                  onChange={(e) => updateDeal('stage', e.target.value)}
                >
                  {stages.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
              <Field label="Project team">
                <select
                  value={draft.deal.owner}
                  onChange={(e) => updateDeal('owner', e.target.value)}
                >
                  <option value="">{sharedTeam}</option>
                  {Array.from(
                    new Set([...partners, ...deals.map((d) => d.owner).filter(Boolean)]),
                  ).map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Follow-up date">
              <input
                type="date"
                value={draft.deal.due}
                onChange={(e) => updateDeal('due', e.target.value)}
              />
            </Field>
            <h3>Agreement</h3>
            <Field label="Billing model">
              <select
                value={draft.deal.model}
                onChange={(e) => updateDeal('model', e.target.value)}
              >
                {models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            {billsByTime(draft.deal.model) && (
              <Field label="Hourly rate (CAD)">
                <input
                  key={draft.version}
                  type="number"
                  min=".01"
                  max="1000000"
                  step=".01"
                  defaultValue={
                    draft.deal.hourlyRateCents ? draft.deal.hourlyRateCents / 100 : ''
                  }
                  onChange={(e) => {
                    const rate = e.currentTarget.valueAsNumber;
                    setDraft((current) =>
                      current && {
                        ...current,
                        deal: {
                          ...current.deal,
                          hourlyRateCents: Number.isFinite(rate) ? Math.round(rate * 100) : null,
                        },
                      },
                    );
                  }}
                />
              </Field>
            )}
            <Field label="Scope">
              <textarea
                value={draft.deal.scope}
                onChange={(e) => updateDeal('scope', e.target.value)}
              />
            </Field>
            <Field label="Payment terms and installments">
              <textarea
                value={draft.deal.terms}
                onChange={(e) => updateDeal('terms', e.target.value)}
              />
            </Field>
            {(['github', 'vercel'] as const).map((k) => (
              <Field key={k} label={k === 'github' ? 'GitHub URL' : 'Vercel URL'}>
                <input
                  type="url"
                  placeholder="https://"
                  value={draft.deal[k]}
                  onChange={(e) => updateDeal(k, e.target.value)}
                />
              </Field>
            ))}
            {warning}
            <button className="crm-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </form>
        </Drawer>
      )}
      {!draft && selected && client && board && (
        <Drawer title="Project details" onClose={close}>
          <div className="crm-content">
            <div className="crm-identity">
              <b>{initials(client.name)}</b>
              <span>{client.name}</span>
            </div>
            <h2>{selected.title}</h2>
            <p>
              {selected.stage} · {selected.owner || sharedTeam}
            </p>
            <div className="crm-project-actions">
              <button
                className="crm-secondary"
                onClick={() =>
                  setDraft({
                    client: { ...client },
                    deal: { ...selected },
                    version: board.version,
                  })
                }
              >
                <Pencil size={15} /> Edit project
              </button>
              {billingAccess && supportsInvoice(selected.model) && (
                <Link
                  className="crm-secondary"
                  href={{ pathname: '/crm/billing', query: { project: selected.id } }}
                >
                  <Wallet size={15} aria-hidden="true" /> Create invoice
                </Link>
              )}
            </div>
            <ProjectLinks
              key={'links-' + selected.id}
              project={selected}
              version={board.version}
              busy={busy}
              request={request}
              initiallyAdding={openLinkForm}
            />
            <ProjectTasks
              key={'tasks-' + selected.id}
              engagementId={selected.id}
              onProgress={updateProgress}
            />
            <ProjectNotes key={'notes-' + selected.id} id={selected.id} />
            {billingAccess && <ProjectInvoices {...projectInvoices} />}
            <h3>Contact</h3>
            <p>
              {client.contact || 'No contact assigned'}{' '}
              {client.email && <a href={'mailto:' + client.email}>{client.email}</a>}
            </p>
            <h3>Agreement</h3>
            <strong>{selected.model}</strong>
            {billsByTime(selected.model) && selected.hourlyRateCents && (
              <p>{money(selected.hourlyRateCents)} / h</p>
            )}
            <p>{selected.scope || 'No scope recorded'}</p>
            {selected.terms && <p>{selected.terms}</p>}
            {(acceptsPayments(selected.model) || selectedPayments.length > 0) && (
              <>
                <h3>Payments</h3>
                <div className="crm-paid">
                  <span>Received from {client.name}</span>
                  <strong>
                    {money(
                      payments
                        .filter((p) =>
                          deals.some(
                            (d) => d.customerId === client.id && d.id === p.engagementId,
                          ),
                        )
                        .reduce((a, p) => a + p.cents, 0),
                    )}
                  </strong>
                </div>
                <ul aria-label="Recorded payments">
                  {selectedPayments.map((payment) => {
                    const invoice = projectInvoices.invoices.find(
                      ({ id }) => id === payment.invoiceId,
                    );
                    return (
                      <li key={payment.id} className="crm-ledger-row">
                        <span>
                          <strong>{money(payment.cents)}</strong> · {payment.date}
                          {payment.invoiceId && (
                            <small>
                              {invoice ? (
                                <Link href={`/crm/billing/invoices/${invoice.id}`}>
                                  {invoice.number}
                                </Link>
                              ) : (
                                'Linked invoice'
                              )}
                            </small>
                          )}
                          {payment.reference && <small>{payment.reference}</small>}
                        </span>
                        {(!payment.invoiceId || billingAccess) && (
                          <button
                            type="button"
                            className="crm-secondary"
                            aria-label={`Delete payment of ${money(payment.cents)} from ${payment.date}`}
                            disabled={busy}
                            onClick={() => {
                              const consequence = payment.invoiceId
                                ? ' This will add the amount back to the invoice balance.'
                                : '';
                              const prompt = `Delete the ${money(payment.cents)} payment from ${payment.date}?${consequence}`;
                              if (!window.confirm(prompt)) return;
                              void request({
                                action: 'deletePayment',
                                paymentId: payment.id,
                                engagementId: payment.engagementId,
                                invoiceId: payment.invoiceId,
                              });
                            }}
                          >
                            <Trash2 size={15} aria-hidden="true" /> Delete
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {acceptsPayments(selected.model) &&
                  (pay ? (
                    <ProjectPaymentForm
                      key={selected.id + pay}
                      id={pay}
                      projectId={selected.id}
                      invoices={projectInvoices.invoices}
                      loading={projectInvoices.loading}
                      busy={busy}
                      billingAccess={billingAccess}
                      coversProjectTime={billsByTime(selected.model)}
                      cancel={() => setPay('')}
                      save={async (payment) => {
                        if (await request({ action: 'payment', payment })) setPay('');
                      }}
                    />
                  ) : (
                    <button
                      className="crm-secondary"
                      onClick={() => setPay(crypto.randomUUID())}
                    >
                      <ArrowDownLeft size={16} /> Record payment
                    </button>
                  ))}
              </>
            )}
            <AgreementLedger
              key={'ledger-' + selected.id}
              board={board}
              deal={selected}
              busy={busy}
              request={request}
              currentMember={currentMember}
              logTimeOpen={logTimeProject === selected.id}
              onOpenLogTime={() => setLogTimeUrl(selected.id)}
              onCloseLogTime={() => setLogTimeUrl('')}
              onHoursSaved={refreshHours}
            />
            {warning}
          </div>
        </Drawer>
      )}
    </main>
  );
}
