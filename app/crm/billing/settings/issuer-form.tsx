'use client';

import Link from 'next/link';
import { useState, type FormEvent, type ReactNode } from 'react';
import {
  issuerLabels,
  issuerIds,
  type IssuerId,
  type IssuerProfile,
  type IssuerSettings,
} from '@/lib/crm/billing-model';
import { saveIssuer } from '../actions';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="crm-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Registration({
  label,
  name,
  value,
}: {
  label: string;
  name: 'gst' | 'qst';
  value: IssuerProfile['gst'];
}) {
  const [status, setStatus] = useState(value.status);
  return (
    <fieldset className="crm-billing-registration">
      <legend>{label}</legend>
      <Field label="Registration status">
        <select
          name={name}
          value={status}
          onChange={(event) => setStatus(event.target.value as typeof status)}
        >
          <option value="pending">To confirm</option>
          <option value="not-registered">Not registered</option>
          <option value="registered">Registered</option>
        </select>
      </Field>
      {status === 'registered' && (
        <div className="crm-pair">
          <Field label={label + ' number'}>
            <input
              name={name + 'Number'}
              maxLength={30}
              required
              defaultValue={value.status === 'registered' ? value.number : ''}
            />
          </Field>
          <Field label={label + ' effective date'}>
            <input
              name={name + 'EffectiveOn'}
              type="date"
              required
              defaultValue={value.status === 'registered' ? value.effectiveOn : ''}
            />
          </Field>
        </div>
      )}
    </fieldset>
  );
}

export default function IssuerForm({
  issuer,
  settings,
}: {
  issuer: IssuerId;
  settings: IssuerSettings;
}) {
  const [current, setCurrent] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const { profile } = current;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const field = (name: string) => String(values.get(name) ?? '').trim();
    const registration = (name: string) =>
      field(name) === 'registered'
        ? {
            status: 'registered',
            number: field(name + 'Number'),
            effectiveOn: field(name + 'EffectiveOn'),
          }
        : { status: field(name) };
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await saveIssuer({
        issuer,
        revision: current.revision,
        profile: {
          legalName: field('legalName'),
          address: field('address'),
          billingEmail: field('billingEmail'),
          neq: field('neq'),
          incorporatedOn: field('incorporatedOn'),
          gst: registration('gst'),
          qst: registration('qst'),
          currency: 'CAD',
          prefix: field('prefix').toUpperCase(),
          paymentDays: Number(field('paymentDays')),
          paymentInstructions: field('paymentInstructions'),
          paymentInstructionsEn: field('paymentInstructionsEn'),
        },
      });
      if (result.data) {
        setCurrent(result.data);
        setMessage({ text: 'Issuer settings saved.', error: false });
      } else setMessage({ text: result.error, error: true });
    } catch {
      setMessage({ text: 'The save could not be confirmed. Try again.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="crm-title">
        <h1>Invoice issuer settings</h1>
      </div>
      <nav className="crm-billing-tabs" aria-label="Choose an issuer">
        {issuerIds.map((id) => (
          <Link
            key={id}
            href={{ pathname: '/crm/billing/settings', query: { issuer: id } }}
            aria-current={id === issuer ? 'page' : undefined}
          >
            {issuerLabels[id]}
          </Link>
        ))}
      </nav>
      <form className="crm-billing-form" onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend>Business identity</legend>
          <div className="crm-pair">
            <Field label="Legal name">
              <input name="legalName" maxLength={180} defaultValue={profile.legalName} />
            </Field>
            <Field label="Billing email">
              <input
                name="billingEmail"
                type="email"
                maxLength={254}
                defaultValue={profile.billingEmail}
              />
            </Field>
          </div>
          <Field label="Billing address">
            <textarea name="address" maxLength={400} defaultValue={profile.address} />
          </Field>
          <div className="crm-pair">
            <Field label="Québec enterprise number (NEQ)">
              <input
                name="neq"
                inputMode="numeric"
                pattern="[0-9]{10}"
                maxLength={10}
                defaultValue={profile.neq}
              />
            </Field>
            {issuer === 'nomasoft-inc' && (
              <Field label="Incorporation date">
                <input
                  name="incorporatedOn"
                  type="date"
                  defaultValue={profile.incorporatedOn}
                />
              </Field>
            )}
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Tax registrations</legend>
          <Registration label="GST/HST" name="gst" value={profile.gst} />
          <Registration label="QST" name="qst" value={profile.qst} />
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Invoice defaults</legend>
          <div className="crm-pair">
            <Field label="Number prefix">
              <input
                name="prefix"
                required
                maxLength={20}
                pattern="[A-Za-z0-9-]{1,20}"
                defaultValue={profile.prefix}
              />
            </Field>
          </div>
          <Field label="Payment due in days">
            <input
              name="paymentDays"
              type="number"
              min="0"
              max="365"
              step="1"
              required
              defaultValue={profile.paymentDays}
            />
          </Field>
          <Field label="Payment instructions (French / default)">
            <textarea
              name="paymentInstructions"
              maxLength={600}
              defaultValue={profile.paymentInstructions}
            />
          </Field>
          <Field label="Payment instructions (English, optional)">
            <textarea
              name="paymentInstructionsEn"
              maxLength={600}
              defaultValue={profile.paymentInstructionsEn}
            />
          </Field>
          <p>English invoices use the default instructions if this field is blank.</p>
        </fieldset>
        <div className="crm-billing-actions">
          <button className="crm-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save issuer'}
          </button>
          {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
        </div>
      </form>
    </>
  );
}
