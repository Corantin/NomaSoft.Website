'use client';
import { useState, useRef, useCallback, useEffect, type FormEvent } from 'react';
import {
  timeMembers,
  timeMember,
  formatDuration,
  installmentTotals,
  type Board,
  type Engagement,
  type editWork,
} from '@/lib/crm/model';

const cad = (value: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(
    value / 100,
  );
const today = () => {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
};
export default function AgreementLedger({
  board,
  deal,
  busy,
  request,
  currentMember,
  logTimeOpen,
  onOpenLogTime,
  onCloseLogTime,
  onHoursSaved,
}: {
  board: Board;
  deal: Engagement;
  busy: boolean;
  request: (body: unknown) => Promise<boolean>;
  currentMember: string;
  logTimeOpen: boolean;
  onOpenLogTime: () => void;
  onCloseLogTime: () => void;
  onHoursSaved: () => void;
}) {
  const [form, setForm] = useState<'' | 'charge' | 'work'>(''),
    [id, setId] = useState('');
  const [editing, setEditing] = useState<typeof editWork._output.previous | null>(null);
  const fixed = deal.model === 'Fixed installments';
  const projectClient = board.customers.find((client) => client.id === deal.customerId);
  const charges = board.charges.filter((c) => c.engagementId === deal.id);
  const { totalCents, paidCents, remainingCents, issuedBalanceCents } = installmentTotals(
    charges,
    board.payments.filter((payment) => payment.engagementId === deal.id),
  );
  const [work, setWork] = useState<(typeof editWork._output.previous)[]>([]);
  const [hoursBusy, setHoursBusy] = useState(true);
  const [hoursError, setHoursError] = useState('');
  const loadHours = useCallback(
    async (entry?: unknown) => {
      setHoursBusy(true);
      setHoursError('');
      try {
        const send = () =>
          fetch('/api/crm/hours?project=' + deal.id, {
            method: entry ? 'POST' : 'GET',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', 'x-nomasoft-crm': '1' },
            body: entry ? JSON.stringify(entry) : undefined,
          });
        const sendRead = () =>
          fetch('/api/crm/hours?project=' + deal.id, { cache: 'no-store' });
        let response = await send();
        if (response.status === 401) {
          const renewed = await fetch('/api/crm/renew', {
            method: 'POST',
            headers: { 'x-nomasoft-crm': '1' },
          });
          if (renewed.status === 401) window.location.replace('/crm/login');
          if (!renewed.ok) throw Error();
          response = await send();
        }
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          if (response.status === 409 || response.status === 404) {
            const latest = await sendRead();
            if (latest.ok) setWork(await latest.json());
          }
          throw Error(result?.error || 'Could not reach the hours sheet.');
        }
        setWork(await response.json());
        if (entry) onHoursSaved();
        return true;
      } catch (error) {
        setHoursError(
          error instanceof Error ? error.message : 'Could not reach the hours sheet.',
        );
        return false;
      } finally {
        setHoursBusy(false);
      }
    },
    [deal.id, onHoursSaved],
  );
  useEffect(() => {
    void loadHours();
  }, [loadHours]);
  const timeDialog = useRef<HTMLDialogElement>(null);
  const timeTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (form !== 'work') return;
    const dialog = timeDialog.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      timeTrigger.current?.focus();
    };
  }, [form]);
  useEffect(() => {
    if (logTimeOpen && form !== 'work') {
      setEditing(null);
      setId(crypto.randomUUID());
      setForm('work');
    } else if (!logTimeOpen && form === 'work' && !editing) {
      setForm('');
    }
  }, [logTimeOpen, form, editing]);
  function closeTimeForm() {
    setForm('');
    setEditing(null);
    if (logTimeOpen) onCloseLogTime();
  }
  function start(action: 'charge' | 'work') {
    setEditing(null);
    setId(crypto.randomUUID());
    setForm(action);
    if (action === 'work') onOpenLogTime();
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const minutes = Number(fields.get('hours')) * 60 + Number(fields.get('minutes'));
    if (form === 'work' && (minutes < 1 || minutes > 1440)) {
      setHoursError('Enter between 1 minute and 24 hours.');
      return;
    }
    const record =
      form === 'charge'
        ? {
            label: fields.get('label'),
            cents: Math.round(Number(fields.get('amount')) * 100),
            due: fields.get('date'),
            issued: false,
          }
        : {
            member: fields.get('member'),
            date: fields.get('date'),
            minutes,
            description: fields.get('description'),
          };
    const row = { id, engagementId: deal.id, ...record };
    if (
      form === 'work'
        ? await loadHours(
            editing ? { action: 'editWork', work: row, previous: editing } : row,
          )
        : await request({ action: form, [form]: row })
    )
      closeTimeForm();
  }
  const timeForm = (
    <form key={id} onSubmit={save} data-saving={hoursBusy}>
      <h2 id="crm-time-title">{editing ? 'Edit time entry' : 'Log time'}</h2>
      <p className="crm-time-project">
        Project: <strong>{deal.title}</strong>
        {projectClient && <> · {projectClient.name}</>}
      </p>
      <label className="crm-field">
        Team member
        <select
          required
          name="member"
          defaultValue={timeMember(editing?.member ?? currentMember)}
        >
          <option value="" disabled>
            Select team member
          </option>
          {timeMembers.map((member) => (
            <option key={member} value={member}>
              {member === timeMember(currentMember) ? `Self (${member})` : member}
            </option>
          ))}
        </select>
      </label>
      <label className="crm-field">
        Date worked
        <input defaultValue={editing?.date ?? today()} required type="date" name="date" />
      </label>
      <div className="crm-pair">
        <label className="crm-field">
          Hours
          <input
            defaultValue={editing ? Math.floor(editing.minutes / 60) : 0}
            required
            type="number"
            min="0"
            max="24"
            step="1"
            name="hours"
          />
        </label>
        <label className="crm-field">
          Minutes
          <input
            defaultValue={editing ? editing.minutes % 60 : 0}
            required
            type="number"
            min="0"
            max="59"
            step="1"
            name="minutes"
          />
        </label>
      </div>
      <label className="crm-field">
        Description
        <input name="description" maxLength={180} defaultValue={editing?.description} />
      </label>
      {hoursError && <p role="alert">{hoursError}</p>}
      <div className="crm-time-actions">
        <button className="crm-primary" disabled={busy || hoursBusy}>
          {editing ? 'Save changes' : 'Save time'}
        </button>
        <button
          type="button"
          className="crm-secondary"
          disabled={hoursBusy}
          onClick={closeTimeForm}
        >
          Cancel
        </button>
      </div>
    </form>
  );
  return (
    <>
      {(fixed || charges.length > 0) && (
        <>
          <h3>Installments</h3>
          {fixed && totalCents > 0 && (
            <p>
              <strong>{cad(paidCents)}</strong> paid of {cad(totalCents)} ·{' '}
              <strong>{cad(remainingCents)}</strong> remaining
            </p>
          )}
          {charges.some((charge) => charge.issued) && (
            <p>
              {issuedBalanceCents >= 0
                ? 'Issued balance'
                : 'Credit against issued installments'}{' '}
              · <strong>{cad(Math.abs(issuedBalanceCents))}</strong>
            </p>
          )}
          {charges.map((c) => (
            <div className="crm-ledger-row" key={c.id}>
              <span>
                <strong>{c.label}</strong>
                <small>
                  {c.due && c.due + ' · '}
                  {cad(c.cents)}
                </small>
              </span>
              {c.issued ? (
                <span>Issued</span>
              ) : !fixed ? (
                <span>Unissued</span>
              ) : (
                <button
                  disabled={busy}
                  onClick={() =>
                    request({ action: 'issue', chargeId: c.id, version: board.version })
                  }
                >
                  Mark issued
                </button>
              )}
            </div>
          ))}
          {fixed && form !== 'charge' && (
            <button className="crm-secondary" onClick={() => start('charge')}>
              Add installment
            </button>
          )}
          {fixed && form === 'charge' && (
            <form onSubmit={save}>
              <label className="crm-field">
                Milestone or service
                <input required name="label" maxLength={180} />
              </label>
              <div className="crm-pair">
                <label className="crm-field">
                  Amount (CAD)
                  <input required type="number" min=".01" step=".01" name="amount" />
                </label>
                <label className="crm-field">
                  Due date (optional)
                  <input type="date" name="date" />
                </label>
              </div>
              <button className="crm-secondary" disabled={busy}>
                Save installment
              </button>
            </form>
          )}
        </>
      )}
      <h3>
        Time tracked{' '}
        {hoursBusy
          ? '…'
          : !hoursError &&
            '· ' + formatDuration(work.reduce((sum, entry) => sum + entry.minutes, 0))}
      </h3>
      {hoursError && form !== 'work' && (
        <p role="alert">
          {hoursError} <button onClick={() => void loadHours()}>Retry</button>
        </p>
      )}
      {work.map((w) => (
        <div key={w.id} className="crm-ledger-row">
          <span>
            <strong>
              {timeMember(w.member) || w.member} · {formatDuration(w.minutes)}
            </strong>
            <small>
              {w.date} {w.description}
            </small>
          </span>
          <button
            type="button"
            className="crm-secondary"
            disabled={hoursBusy || form === 'work'}
            aria-label={'Edit time entry for ' + w.member + ' on ' + w.date}
            onClick={(event) => {
              timeTrigger.current = event.currentTarget;
              setId(w.id);
              setEditing(w);
              setForm('work');
              setHoursError('');
            }}
          >
            Edit
          </button>
        </div>
      ))}
      <button
        className="crm-secondary"
        disabled={hoursBusy}
        onClick={(event) => {
          timeTrigger.current = event.currentTarget;
          setHoursError('');
          start('work');
        }}
      >
        Log time
      </button>
      {form === 'work' && (
        <dialog
          ref={timeDialog}
          className="crm-time-dialog"
          aria-labelledby="crm-time-title"
          onCancel={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!hoursBusy) closeTimeForm();
          }}
        >
          {timeForm}
        </dialog>
      )}
    </>
  );
}
