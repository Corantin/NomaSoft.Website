'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowRight, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDuration } from '@/lib/crm/model';
import {
  invoiceAmounts,
  invoiceIssueDate,
  invoiceIssuerProblem,
  invoiceTaxOptions,
  issueInvoiceInput,
  issuerIds,
  issuerLabels,
  taxLabels,
  type InvoiceLanguage,
  type IssueInvoiceInput,
  type IssuerId,
  type IssuerSettings,
} from '@/lib/crm/billing-model';
import { createInvoice, loadIssuer, loadSources } from './actions';

type Source = NonNullable<Awaited<ReturnType<typeof loadSources>>['data']>[number];

function InvoiceTotals({
  subtotal,
  tax,
  money,
}: {
  subtotal: number;
  tax: IssueInvoiceInput['taxTreatment'] | '';
  money: (cents: number) => string;
}) {
  if (!tax)
    return (
      <p className="crm-draft-total">
        Subtotal <strong>{money(subtotal)} CAD</strong>
      </p>
    );
  const totals = invoiceAmounts(subtotal, tax);
  return (
    <dl className="crm-billing-totals" aria-label="Invoice totals">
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
        <dd>{money(totals.totalCents)} CAD</dd>
      </div>
    </dl>
  );
}

export default function InvoiceForm({
  projects,
  initialProject,
}: {
  projects: { id: string; title: string; customer: string; customerEmail: string }[];
  initialProject: string;
}) {
  const [issuer, setIssuer] = useState<IssuerId | ''>('');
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
  const requestId = useRef('');
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const selectedProject = projects.find(({ id }) => id === project);
  const selectedItems = sources?.filter((source) => selected.includes(source.id)) ?? [];
  const subtotal = selectedItems.reduce((sum, source) => sum + source.amountCents, 0);
  const issuerProblem =
    issuer &&
    settings &&
    (settings.revision
      ? invoiceIssuerProblem(issuer, settings.profile, language, invoiceIssueDate())
      : 'Set up this issuer before creating an invoice.');
  const taxOptions = settings ? invoiceTaxOptions(settings.profile) : [];

  useEffect(() => {
    if (!issuer) return;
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

  useEffect(() => {
    if (review) reviewTitle.current?.focus();
    else if (requestId.current) reviewButton.current?.focus();
  }, [review]);

  function startReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      review ||
      !issuer ||
      !settings?.revision ||
      issuerProblem ||
      !tax ||
      !taxOptions.includes(tax)
    )
      return;
    if (!selected.length) {
      setError('Select at least one billable item to continue.');
      return;
    }
    const values = new FormData(event.currentTarget);
    requestId.current ||= crypto.randomUUID();
    const draft = issueInvoiceInput.safeParse({
      requestId: requestId.current,
      issuer,
      issuerRevision: settings.revision,
      language,
      project,
      taxTreatment: tax,
      sources: selected,
      expectedSubtotalCents: subtotal,
      customerName: values.get('customerName'),
      recipientEmail: values.get('recipientEmail'),
      customerAddress: values.get('customerAddress'),
      servicePeriod: values.get('servicePeriod'),
    });
    if (!draft.success) {
      const field = draft.error.issues[0]?.path[0];
      setError(
        field === 'customerName'
          ? 'Enter the client’s legal name.'
          : field === 'recipientEmail'
            ? 'Enter a valid recipient email address or leave it blank.'
            : field === 'sources'
              ? 'Select up to 300 billable items per invoice.'
              : 'Check the invoice details before continuing.',
      );
      return;
    }
    setError('');
    setReview(draft.data);
  }

  async function issue() {
    if (!review || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await createInvoice(review);
      if (result.data) {
        window.location.assign(`/crm/billing/invoices/${result.data.id}`);
        return;
      }
      setError(result.error);
    } catch {
      setError('Issuance could not be confirmed. Retry the same invoice.');
    }
    setBusy(false);
  }

  const money = (cents: number) =>
    new Intl.NumberFormat(review?.language === 'fr' ? 'fr-CA' : 'en-CA', {
      style: 'currency',
      currency: settings?.profile.currency ?? 'CAD',
    }).format(cents / 100);

  return (
    <section className="crm-invoice-builder" aria-label="Create an invoice">
      <ol className="crm-invoice-steps" aria-label="Invoice creation steps">
        <li aria-current={!review ? 'step' : undefined}>
          <span>1</span> Build invoice
        </li>
        <li aria-current={review ? 'step' : undefined}>
          <span>2</span> Review and issue
        </li>
      </ol>

      <form className="crm-invoice-draft" hidden={!!review} onSubmit={startReview}>
        <div className="crm-invoice-draft-grid">
          <fieldset className="crm-invoice-card">
            <legend>Invoice details</legend>
            <label className="crm-field">
              <span>Project</span>
              <select
                value={project}
                required
                onChange={(event) => {
                  setSelected([]);
                  setSources(undefined);
                  setSourceError('');
                  setError('');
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
            {selectedProject && (
              <>
                <div className="crm-pair">
                  <label className="crm-field">
                    <span>Issued by</span>
                    <select
                      value={issuer}
                      onChange={(event) => {
                        setSettings(undefined);
                        setIssuerError('');
                        setTax('');
                        setIssuer(event.target.value as IssuerId | '');
                      }}
                    >
                      <option value="">Choose an issuer</option>
                      {issuerIds.map((id) => (
                        <option key={id} value={id}>
                          {issuerLabels[id]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="crm-field">
                    <span>Invoice language</span>
                    <select
                      value={language}
                      onChange={(event) =>
                        setLanguage(event.target.value as InvoiceLanguage)
                      }
                    >
                      <option value="fr">Français</option>
                      <option value="en">English</option>
                    </select>
                  </label>
                </div>
                {issuerError ? (
                  <p className="crm-invoice-feedback" role="alert">
                    {issuerError}
                  </p>
                ) : !issuer ? null : !settings ? (
                  <p className="crm-invoice-hint" role="status">
                    Loading issuer details…
                  </p>
                ) : issuerProblem ? (
                  <p className="crm-invoice-feedback" role="status">
                    {issuerProblem}{' '}
                    <Link
                      className="crm-invoice-settings-link"
                      href={{ pathname: '/crm/billing/settings', query: { issuer } }}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open issuer settings
                    </Link>
                  </p>
                ) : (
                  <p className="crm-invoice-hint">
                    {settings.profile.legalName} · {settings.profile.currency} ·{' '}
                    {settings.profile.paymentDays === 0
                      ? 'Due on issue'
                      : `${settings.profile.paymentDays} days to pay`}
                  </p>
                )}
                <div key={project}>
                  <label className="crm-field">
                    <span>Client legal name</span>
                    <input
                      name="customerName"
                      required
                      maxLength={180}
                      defaultValue={selectedProject.customer}
                    />
                  </label>
                  <label className="crm-field">
                    <span>
                      Send to email <small>Optional</small>
                    </span>
                    <input
                      type="email"
                      name="recipientEmail"
                      autoComplete="off"
                      maxLength={254}
                      defaultValue={selectedProject.customerEmail}
                    />
                  </label>
                  <details className="crm-invoice-extra">
                    <summary>
                      <ChevronDown size={15} aria-hidden="true" /> Optional invoice
                      details
                    </summary>
                    <label className="crm-field">
                      <span>Client billing address</span>
                      <textarea name="customerAddress" maxLength={400} />
                    </label>
                    <label className="crm-field">
                      <span>Service period or milestone</span>
                      <input name="servicePeriod" maxLength={180} />
                    </label>
                  </details>
                </div>
              </>
            )}
          </fieldset>

          {selectedProject && (
            <fieldset className="crm-invoice-card">
              <legend>Billable items</legend>
              {sourceError ? (
                <p role="alert">{sourceError}</p>
              ) : !sources ? (
                <p role="status">Loading billable items…</p>
              ) : !sources.length ? (
                <p>No available billable items for this project.</p>
              ) : (
                <>
                  <div className="crm-invoice-item-toolbar">
                    <span>
                      {selected.length} of {sources.length} selected
                    </span>
                    {sources.length <= 300 && (
                      <button
                        className="crm-secondary"
                        type="button"
                        onClick={() => {
                          setSelected(
                            selected.length === sources.length
                              ? []
                              : sources.map(({ id }) => id),
                          );
                          setError('');
                        }}
                      >
                        {selected.length === sources.length
                          ? 'Clear selection'
                          : 'Select all'}
                      </button>
                    )}
                  </div>
                  <p className="crm-invoice-hint">
                    Skip items already invoiced outside the CRM.
                  </p>
                  <div className="crm-invoice-item-list">
                    {sources.map((source) => {
                      const checked = selected.includes(source.id);
                      return (
                        <label className="crm-billing-source" key={source.id}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!checked && selected.length >= 300}
                            onChange={(event) => {
                              setSelected(
                                event.target.checked
                                  ? [...selected, source.id]
                                  : selected.filter((id) => id !== source.id),
                              );
                              setError('');
                            }}
                          />
                          <span>
                            {source.selectionLabel}
                            {'minutes' in source &&
                              typeof source.minutes === 'number' && (
                                <small>{formatDuration(source.minutes)}</small>
                              )}
                          </span>
                          <strong>{money(source.amountCents)}</strong>
                        </label>
                      );
                    })}
                  </div>
                  {selected.length >= 300 && (
                    <p className="crm-invoice-hint">300-item limit reached.</p>
                  )}
                  <label className="crm-field crm-invoice-tax">
                    <span>Tax treatment</span>
                    <select
                      value={tax}
                      required
                      disabled={!settings || !!issuerProblem}
                      onChange={(event) => setTax(event.target.value as typeof tax)}
                    >
                      <option value="">Choose the applicable treatment</option>
                      {taxOptions.map((id) => (
                        <option key={id} value={id}>
                          {taxLabels[id]}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </fieldset>
          )}
        </div>
        {selectedProject && (
          <div className="crm-invoice-draft-footer">
            {!!selected.length && (
              <InvoiceTotals subtotal={subtotal} tax={tax} money={money} />
            )}
            <div className="crm-billing-actions crm-invoice-actions">
              <button
                ref={reviewButton}
                className="crm-primary"
                disabled={!settings?.revision || !!issuerProblem || !sources?.length}
              >
                Review invoice <ArrowRight size={16} aria-hidden="true" />
              </button>
              {error && !review && <p role="alert">{error}</p>}
            </div>
          </div>
        )}
      </form>

      {review && settings && (
        <section
          className="crm-invoice-card crm-invoice-review"
          aria-labelledby="invoice-review-title"
        >
          <h2 id="invoice-review-title" ref={reviewTitle} tabIndex={-1}>
            Review invoice
          </h2>
          <dl className="crm-invoice-review-details">
            <div>
              <dt>Project</dt>
              <dd>{selectedProject?.title}</dd>
            </div>
            <div>
              <dt>Issued by</dt>
              <dd>{settings.profile.legalName}</dd>
            </div>
            <div>
              <dt>Bill to</dt>
              <dd>
                {review.customerName}
                {review.customerAddress && <small>{review.customerAddress}</small>}
              </dd>
            </div>
            {review.recipientEmail && (
              <div>
                <dt>Send to email</dt>
                <dd>{review.recipientEmail}</dd>
              </div>
            )}
            {review.servicePeriod && (
              <div>
                <dt>Service period or milestone</dt>
                <dd>{review.servicePeriod}</dd>
              </div>
            )}
            <div>
              <dt>Invoice language</dt>
              <dd>{review.language === 'fr' ? 'Français' : 'English'}</dd>
            </div>
            <div>
              <dt>Payment terms</dt>
              <dd>
                {settings.profile.paymentDays === 0
                  ? 'Due on issue'
                  : `${settings.profile.paymentDays} days to pay`}
              </dd>
            </div>
            <div>
              <dt>Tax treatment</dt>
              <dd>{taxLabels[review.taxTreatment]}</dd>
            </div>
          </dl>
          <h3>Selected items</h3>
          <ul className="crm-invoice-item-list">
            {selectedItems.map((source) => (
              <li className="crm-invoice-review-item" key={source.id}>
                <span>{source.selectionLabel}</span>
                <strong>{money(source.amountCents)}</strong>
              </li>
            ))}
          </ul>
          <InvoiceTotals
            subtotal={review.expectedSubtotalCents}
            tax={review.taxTreatment}
            money={money}
          />
          <div className="crm-invoice-review-footer">
            <button
              className="crm-secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                setReview(undefined);
                setError('');
              }}
            >
              <ArrowLeft size={16} aria-hidden="true" /> Edit draft
            </button>
            <div className="crm-invoice-confirm">
              <p className="crm-invoice-hint">
                You can email the invoice after issuing it.
              </p>
              <button
                className="crm-primary"
                type="button"
                disabled={busy}
                aria-busy={busy}
                onClick={issue}
              >
                {busy ? 'Issuing…' : 'Issue invoice'}
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="crm-invoice-feedback">
              {error}
            </p>
          )}
        </section>
      )}
    </section>
  );
}
