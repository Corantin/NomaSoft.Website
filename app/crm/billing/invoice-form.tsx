'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { formatDuration } from '@/lib/crm/model';
import {
  invoiceAmounts,
  issuerIds,
  issuerLabels,
  taxLabels,
  taxTreatments,
  type InvoiceLanguage,
  type IssueInvoiceInput,
  type IssuerId,
  type IssuerSettings,
} from '@/lib/crm/billing-model';
import { createInvoice, loadIssuer, loadSources } from './actions';

type Source = NonNullable<Awaited<ReturnType<typeof loadSources>>['data']>[number];

export default function InvoiceForm({
  projects,
  initialProject,
}: {
  projects: { id: string; title: string; customer: string; customerEmail: string }[];
  initialProject: string;
}) {
  const [issuer, setIssuer] = useState<IssuerId>('nomasoft-inc');
  const [language, setLanguage] = useState<InvoiceLanguage>('fr');
  const [settings, setSettings] = useState<IssuerSettings>();
  const [project, setProject] = useState(initialProject);
  const [sources, setSources] = useState<Source[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [tax, setTax] = useState<IssueInvoiceInput['taxTreatment'] | ''>('');
  const [issuerError, setIssuerError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState<IssueInvoiceInput>();
  const [busy, setBusy] = useState(false);
  const currency = settings?.profile.currency ?? 'CAD';
  const selectedProject = projects.find(({ id }) => id === project);
  const money = (cents: number) =>
    new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(cents / 100);
  const totals = invoiceAmounts(
    sources
      ?.filter((source) => selected.includes(source.id))
      .reduce((sum, source) => sum + source.amountCents, 0) ?? 0,
    tax || 'no-tax-collected',
  );

  useEffect(() => {
    let current = true;
    loadIssuer(issuer)
      .then(({ data, error }) => {
        if (!current) return;
        if (data) setSettings(data);
        else setIssuerError(error);
      })
      .catch(() => {
        if (current) setIssuerError('Could not load the issuer. Reload to try again.');
      });
    return () => {
      current = false;
    };
  }, [issuer]);

  useEffect(() => {
    if (!project) return;
    let current = true;
    loadSources(project)
      .then(({ data, error }) => {
        if (!current) return;
        if (data) setSources(data);
        else setSourceError(error);
      })
      .catch(() => {
        if (current) setSourceError('Could not load the project’s billing items.');
      });
    return () => {
      current = false;
    };
  }, [project]);

  function startReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings?.revision || !selected.length || !tax) return;
    const values = new FormData(event.currentTarget);
    setError('');
    setReview({
      requestId: crypto.randomUUID(),
      issuer,
      issuerRevision: settings.revision,
      language,
      project,
      taxTreatment: tax,
      sources: selected,
      expectedSubtotalCents: totals.subtotalCents,
      customerName: String(values.get('customerName') ?? ''),
      recipientEmail: String(values.get('recipientEmail') ?? ''),
      customerAddress: String(values.get('customerAddress') ?? ''),
      servicePeriod: String(values.get('servicePeriod') ?? ''),
    });
  }

  async function issue() {
    if (!review || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await createInvoice(review);
      if (result.data) window.location.assign(`/crm/billing/invoices/${result.data.id}`);
      else setError(result.error);
    } catch {
      setError(
        'Issuance could not be confirmed. Retry this request before starting another.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="crm-billing-form" onSubmit={startReview}>
      <fieldset disabled={!!review}>
        <legend>New invoice</legend>
        <label className="crm-field">
          <span>Invoice language</span>
          <select
            value={language}
            onChange={(event) => setLanguage(event.target.value as InvoiceLanguage)}
          >
            <option value="fr">Français</option>
            <option value="en">English</option>
          </select>
        </label>
        <div className="crm-pair">
          <label className="crm-field">
            <span>Invoice issuer</span>
            <select
              value={issuer}
              onChange={(event) => {
                setSettings(undefined);
                setIssuerError('');
                setIssuer(event.target.value as IssuerId);
              }}
            >
              {issuerIds.map((id) => (
                <option key={id} value={id}>
                  {issuerLabels[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="crm-field">
            <span>Project</span>
            <select
              value={project}
              required
              onChange={(event) => {
                setSelected([]);
                setSources(undefined);
                setSourceError('');
                setProject(event.target.value);
              }}
            >
              <option value="">Choose a project</option>
              {projects.map(({ id, title }) => (
                <option value={id} key={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        </div>
        {issuerError && <p role="alert">{issuerError}</p>}
        {settings &&
          (!settings.revision ? (
            <p>
              Set up{' '}
              <Link href={{ pathname: '/crm/billing/settings', query: { issuer } }}>
                {issuerLabels[issuer]}
              </Link>{' '}
              before issuing.
            </p>
          ) : (
            <p>
              Issued by{' '}
              <strong>{settings.profile.legalName || issuerLabels[issuer]}</strong> ·{' '}
              {currency} · {settings.profile.paymentDays} days to pay
            </p>
          ))}
        <label className="crm-field">
          <span>Client legal name</span>
          <input
            name="customerName"
            required
            maxLength={180}
            key={project}
            defaultValue={selectedProject?.customer ?? ''}
          />
        </label>
        <label className="crm-field">
          <span>Send to email (optional)</span>
          <input
            type="email"
            name="recipientEmail"
            autoComplete="off"
            maxLength={254}
            key={project}
            defaultValue={selectedProject?.customerEmail ?? ''}
          />
        </label>
        <label className="crm-field">
          <span>Client billing address (optional)</span>
          <textarea name="customerAddress" maxLength={400} />
        </label>
        <label className="crm-field">
          <span>Service period or milestone (optional)</span>
          <input name="servicePeriod" maxLength={180} />
        </label>
        <label className="crm-field">
          <span>Tax treatment</span>
          <select
            value={tax}
            required
            onChange={(event) => setTax(event.target.value as typeof tax)}
          >
            <option value="">Choose the applicable treatment</option>
            {taxTreatments.map((id) => (
              <option key={id} value={id}>
                {taxLabels[id]}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      {project && (
        <fieldset disabled={!!review}>
          <legend>Billable items</legend>
          <p>
            Select work or milestones that haven’t already been invoiced outside the CRM.
          </p>
          {sourceError ? (
            <p role="alert">{sourceError}</p>
          ) : !sources ? (
            <p role="status">Loading billable items…</p>
          ) : sources.length === 0 ? (
            <p>No available billable items for this project.</p>
          ) : (
            sources.map((source) => (
              <label className="crm-billing-source" key={source.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(source.id)}
                  onChange={(event) => {
                    setSelected(
                      event.target.checked
                        ? [...selected, source.id]
                        : selected.filter((id) => id !== source.id),
                    );
                  }}
                />
                <span>
                  {source.selectionLabel}
                  {'minutes' in source && typeof source.minutes === 'number'
                    ? ' · ' + formatDuration(source.minutes)
                    : ''}
                </span>
                <strong>{money(source.amountCents)}</strong>
              </label>
            ))
          )}
        </fieldset>
      )}
      {!!selected.length && (
        <dl className="crm-billing-totals" aria-label="Invoice preview">
          <div>
            <dt>Subtotal</dt>
            <dd>{money(totals.subtotalCents)}</dd>
          </div>
          {tax === 'quebec-standard' && (
            <>
              <div>
                <dt>GST</dt>
                <dd>{money(totals.gstCents)}</dd>
              </div>
              <div>
                <dt>QST</dt>
                <dd>{money(totals.qstCents)}</dd>
              </div>
            </>
          )}
          <div>
            <dt>Total</dt>
            <dd>
              {money(totals.totalCents)} {currency}
            </dd>
          </div>
        </dl>
      )}
      <div className="crm-billing-actions crm-invoice-actions">
        {review ? (
          <>
            <button
              className="crm-secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                setReview(undefined);
                setError('');
              }}
            >
              Back to draft
            </button>
            <button
              className="crm-primary"
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={issue}
            >
              {busy ? 'Issuing…' : 'Issue invoice'}
            </button>
          </>
        ) : (
          <button
            className="crm-primary"
            disabled={!settings?.revision || !selected.length}
          >
            Review invoice
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </form>
  );
}
