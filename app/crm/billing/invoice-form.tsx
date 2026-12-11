'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowRight, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDuration } from '@/lib/crm/model';
import {
  cadInputToCents,
  developmentLineDescription,
  maxInvoiceCustomLines,
  invoiceAmounts,
  invoiceIssueDate,
  invoiceIssuerProblem,
  invoiceTaxOptions,
  previewInvoiceInput,
  issuerIds,
  issuerLabels,
  taxLabels,
  type InvoiceLanguage,
  type IssueInvoiceInput,
  type IssuerId,
  type IssuerSettings,
} from '@/lib/crm/billing-model';
import { frenchAdvanceDescription } from '@/lib/crm/invoice-copy';
import { createInvoice, loadIssuer, loadSources, reviewInvoice } from './actions';

type Source = NonNullable<Awaited<ReturnType<typeof loadSources>>['data']>[number];
type Preview = NonNullable<Awaited<ReturnType<typeof reviewInvoice>>['data']>;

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
  initialDraft,
}: {
  projects: { id: string; title: string; customer: string; customerEmail: string }[];
  initialProject: string;
  initialDraft?: Preview;
}) {
  const initialInput = initialDraft?.input;
  const [issuer, setIssuer] = useState<IssuerId | ''>(initialInput?.issuer ?? '');
  const [language, setLanguage] = useState<InvoiceLanguage>(
    initialInput?.language ?? 'fr',
  );
  const [settings, setSettings] = useState<IssuerSettings>();
  const preserveDraftSelection = useRef(Boolean(initialInput));
  const [project, setProject] = useState(initialInput?.project ?? initialProject);
  const [sources, setSources] = useState<Source[]>();
  const [selected, setSelected] = useState<string[]>(initialInput?.sources ?? []);
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (initialInput?.overrides ?? []).map(({ sourceId, minutes }) => [
        sourceId,
        String(minutes),
      ]),
    ),
  );
  const [customLines, setCustomLines] = useState(() =>
    (initialInput?.customLines ?? []).map(({ description, amountCents }, id) => ({
      id,
      description,
      amount: (amountCents / 100).toFixed(2),
    })),
  );
  const nextCustomLineId = useRef(customLines.length);
  const [includeAdvance, setIncludeAdvance] = useState(Boolean(initialInput?.advance));
  const [advanceDescription, setAdvanceDescription] = useState(
    initialInput?.advance?.description,
  );
  const [advanceAmount, setAdvanceAmount] = useState(
    initialInput?.advance ? (initialInput.advance.amountCents / 100).toFixed(2) : '',
  );
  const [tax, setTax] = useState<IssueInvoiceInput['taxTreatment'] | ''>(
    initialInput?.taxTreatment ?? '',
  );
  const [issuerError, setIssuerError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState<Preview | undefined>(initialDraft);
  const saved = useRef(initialDraft);
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestId = useRef('');
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const restoredInput = initialInput?.project === project ? initialInput : undefined;
  const selectedProject = projects.find(({ id }) => id === project);
  const selectedIds = new Set(selected);
  const selectedItems = sources?.filter((source) => selectedIds.has(source.id)) ?? [];
  const overrides = selectedItems.flatMap(({ id }) =>
    quantities[id] ? [{ sourceId: id, minutes: Number(quantities[id]) }] : [],
  );
  const advanceCents = includeAdvance ? cadInputToCents(advanceAmount) : 0;
  const hourlyRate = sources?.[0]?.rateCents;
  const developmentMinutes = selectedItems.reduce(
    (sum, { id, minutes }) => sum + (Number(quantities[id]) || minutes || 0),
    0,
  );
  const developmentCents = Math.round((developmentMinutes * (hourlyRate ?? 0)) / 60);
  const additionalLines = customLines.map(({ description, amount }) => ({
    description,
    amountCents: cadInputToCents(amount),
  }));
  const subtotal =
    (hourlyRate === undefined
      ? selectedItems.reduce((sum, { amountCents }) => sum + amountCents, 0)
      : developmentCents) +
    additionalLines.reduce((sum, { amountCents }) => sum + (amountCents || 0), 0) +
    (advanceCents || 0);
  const hasExtraLines = includeAdvance || customLines.length > 0;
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
        if (data) {
          setSources(data);
          if (
            !preserveDraftSelection.current &&
            data[0]?.minutes !== undefined &&
            data.length <= 300
          )
            setSelected(data.map(({ id }) => id));
        } else setSourceError(error);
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

  async function startReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      review ||
      busy ||
      !issuer ||
      !settings?.revision ||
      issuerProblem ||
      !tax ||
      !taxOptions.includes(tax)
    )
      return;
    if (!selected.length && !hasExtraLines) {
      setError('Select billable work or add an invoice line.');
      return;
    }
    const values = new FormData(event.currentTarget);
    const draft = previewInvoiceInput.safeParse({
      issuer,
      issuerRevision: settings.revision,
      language,
      project,
      taxTreatment: tax,
      sources: selected,
      overrides: overrides.length ? overrides : undefined,
      customLines: additionalLines.length ? additionalLines : undefined,
      advance: includeAdvance
        ? { amountCents: advanceCents, description: values.get('advanceDescription') }
        : undefined,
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
              : field === 'advance'
                ? 'Enter a description and a positive advance amount with up to two decimal places.'
                : field === 'customLines'
                  ? 'Enter a description and a positive CAD amount for each custom line.'
                  : 'Check the invoice details before continuing.',
      );
      return;
    }
    setError('');
    setBusy(true);
    try {
      const existing = saved.current;
      const result = await reviewInvoice({
        ...draft.data,
        ...(existing
          ? { draftId: existing.draftId, draftRevision: existing.previewRevision }
          : {}),
      });
      if (result.data) {
        requestId.current = crypto.randomUUID();
        saved.current = result.data;
        setReview(result.data);
      } else {
        setError(result.error);
      }
    } catch {
      setError('Could not preview the invoice. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function issue() {
    if (!review || busy) return;
    setBusy(true);
    setError('');
    try {
      requestId.current ||= crypto.randomUUID();
      const result = await createInvoice({
        ...review.input,
        draftId: review.draftId,
        previewRevision: review.previewRevision,
        expectedSubtotalCents: review.subtotalCents,
        requestId: requestId.current,
      });
      if (result.data) {
        window.location.assign(`/crm/billing/invoices/${result.data.id}`);
        return;
      }
      setUncertain(result.error === 'Billing could not be reached. Try again.');
      setError(result.error);
    } catch {
      setUncertain(true);
      setError('Issuance could not be confirmed. Retry the same invoice.');
    }
    setBusy(false);
  }

  const money = (cents: number) =>
    new Intl.NumberFormat(
      (review?.input.language ?? language) === 'fr' ? 'fr-CA' : 'en-CA',
      {
        style: 'currency',
        currency: review?.profile.currency ?? settings?.profile.currency ?? 'CAD',
      },
    ).format(cents / 100);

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
        <fieldset className="crm-invoice-draft-grid crm-invoice-inputs" disabled={busy}>
          <fieldset className="crm-invoice-card">
            <legend>Invoice details</legend>
            <label className="crm-field">
              <span>Project</span>
              <select
                value={project}
                required
                onChange={(event) => {
                  preserveDraftSelection.current = false;
                  setSelected([]);
                  setCustomLines([]);
                  setQuantities({});
                  setIncludeAdvance(false);
                  setAdvanceDescription(undefined);
                  setAdvanceAmount('');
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
                      defaultValue={
                        restoredInput?.customerName ?? selectedProject.customer
                      }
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
                      defaultValue={
                        restoredInput?.recipientEmail ?? selectedProject.customerEmail
                      }
                    />
                  </label>
                  <details className="crm-invoice-extra">
                    <summary>
                      <ChevronDown size={15} aria-hidden="true" /> Optional invoice
                      details
                    </summary>
                    <label className="crm-field">
                      <span>Client billing address</span>
                      <textarea
                        name="customerAddress"
                        maxLength={400}
                        defaultValue={restoredInput?.customerAddress}
                      />
                    </label>
                    <label className="crm-field">
                      <span>Service period or milestone</span>
                      <input
                        name="servicePeriod"
                        maxLength={180}
                        defaultValue={restoredInput?.servicePeriod}
                      />
                    </label>
                  </details>
                </div>
              </>
            )}
          </fieldset>

          {selectedProject && (
            <fieldset className="crm-invoice-card">
              <legend>Invoice lines</legend>
              {sourceError ? (
                <p role="alert">{sourceError}</p>
              ) : !sources ? (
                <p role="status">Loading billable items…</p>
              ) : !sources.length ? (
                <p>No available billable items for this project.</p>
              ) : (
                <details
                  className="crm-invoice-extra"
                  open={hourlyRate === undefined}
                  onInvalid={(event) => {
                    event.currentTarget.open = true;
                  }}
                >
                  <summary>
                    <ChevronDown size={15} aria-hidden="true" />
                    {hourlyRate === undefined
                      ? 'Choose billable installments'
                      : `${developmentLineDescription(language)} · ${formatDuration(developmentMinutes)} · ${money(developmentCents)}`}
                  </summary>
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
                      const checked = selectedIds.has(source.id);
                      return (
                        <div key={source.id}>
                          <label className="crm-billing-source">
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
                          {checked && source.minutes !== undefined && (
                            <label className="crm-field crm-invoice-quantity">
                              <span>
                                Billed minutes <small>Optional override</small>
                              </span>
                              <input
                                type="number"
                                min={1}
                                max={100000}
                                step={1}
                                placeholder={String(source.minutes)}
                                value={quantities[source.id] ?? ''}
                                aria-label={`Billed minutes for ${source.selectionLabel}`}
                                onChange={(event) =>
                                  setQuantities({
                                    ...quantities,
                                    [source.id]: event.target.value,
                                  })
                                }
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {selected.length >= 300 && (
                    <p className="crm-invoice-hint">300-item limit reached.</p>
                  )}
                  {hourlyRate !== undefined && selectedItems.length > 0 && (
                    <p className="crm-invoice-hint">
                      An override changes billed minutes only. The selected entry is fully
                      accounted for by this invoice.
                    </p>
                  )}
                </details>
              )}
              <div className="crm-invoice-custom-lines">
                {customLines.map(({ id, description, amount }, index) => (
                  <div className="crm-invoice-custom-line" key={id}>
                    <label className="crm-field">
                      <span>Description</span>
                      <input
                        required
                        aria-label={`Description for custom line ${index + 1}`}
                        maxLength={600}
                        value={description}
                        onChange={(event) =>
                          setCustomLines(
                            customLines.map((line) =>
                              line.id === id
                                ? { ...line, description: event.target.value }
                                : line,
                            ),
                          )
                        }
                      />
                    </label>
                    <label className="crm-field">
                      <span>Amount (CAD)</span>
                      <input
                        required
                        aria-label={`CAD amount for custom line ${index + 1}`}
                        inputMode="decimal"
                        type="number"
                        min="0.01"
                        max="100000000"
                        step="0.01"
                        value={amount}
                        onChange={(event) =>
                          setCustomLines(
                            customLines.map((line) =>
                              line.id === id
                                ? { ...line, amount: event.target.value }
                                : line,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      className="crm-secondary"
                      type="button"
                      aria-label={`Remove custom line ${index + 1}`}
                      onClick={() =>
                        setCustomLines(customLines.filter((line) => line.id !== id))
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  className="crm-secondary"
                  type="button"
                  disabled={customLines.length >= maxInvoiceCustomLines}
                  onClick={() =>
                    setCustomLines([
                      ...customLines,
                      { id: nextCustomLineId.current++, description: '', amount: '' },
                    ])
                  }
                >
                  Add custom line
                </button>
              </div>
              <label className="crm-invoice-advance-toggle">
                <input
                  type="checkbox"
                  checked={includeAdvance}
                  onChange={(event) => setIncludeAdvance(event.target.checked)}
                />
                Add an advance line
              </label>
              {includeAdvance && (
                <>
                  <label className="crm-field">
                    <span>Advance description</span>
                    <input
                      name="advanceDescription"
                      required
                      maxLength={600}
                      value={
                        advanceDescription ??
                        (language === 'fr' ? frenchAdvanceDescription : '')
                      }
                      onChange={(event) => setAdvanceDescription(event.target.value)}
                    />
                  </label>
                  <label className="crm-field">
                    <span>Advance amount before tax (CAD)</span>
                    <input
                      required
                      inputMode="decimal"
                      type="number"
                      min="0.01"
                      max="100000000"
                      step="0.01"
                      value={advanceAmount}
                      onChange={(event) => setAdvanceAmount(event.target.value)}
                    />
                  </label>
                </>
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
            </fieldset>
          )}
        </fieldset>
        {selectedProject && (
          <div className="crm-invoice-draft-footer">
            {(selected.length > 0 || hasExtraLines) && (
              <InvoiceTotals subtotal={subtotal} tax={tax} money={money} />
            )}
            <div className="crm-billing-actions crm-invoice-actions">
              <button
                ref={reviewButton}
                className="crm-primary"
                disabled={
                  busy ||
                  !settings?.revision ||
                  !!issuerProblem ||
                  (!sources?.length && !hasExtraLines)
                }
              >
                {busy ? 'Calculating…' : 'Review invoice'}{' '}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              {error && !review && <p role="alert">{error}</p>}
            </div>
          </div>
        )}
      </form>

      {review && (
        <section
          className="crm-invoice-card crm-invoice-review"
          aria-labelledby="invoice-review-title"
        >
          <h2 id="invoice-review-title" ref={reviewTitle} tabIndex={-1}>
            Review invoice <small className="crm-invoice-draft-tag">Draft</small>
          </h2>
          <dl className="crm-invoice-review-details">
            <div>
              <dt>Project</dt>
              <dd>{selectedProject?.title}</dd>
            </div>
            <div>
              <dt>Issued by</dt>
              <dd>{review.profile.legalName}</dd>
            </div>
            <div>
              <dt>Bill to</dt>
              <dd>
                {review.input.customerName}
                {review.input.customerAddress && (
                  <small>{review.input.customerAddress}</small>
                )}
              </dd>
            </div>
            {review.input.recipientEmail && (
              <div>
                <dt>Send to email</dt>
                <dd>{review.input.recipientEmail}</dd>
              </div>
            )}
            {review.input.servicePeriod && (
              <div>
                <dt>Service period or milestone</dt>
                <dd>{review.input.servicePeriod}</dd>
              </div>
            )}
            <div>
              <dt>Invoice language</dt>
              <dd>{review.input.language === 'fr' ? 'Français' : 'English'}</dd>
            </div>
            <div>
              <dt>Payment terms</dt>
              <dd>
                {review.profile.paymentDays === 0
                  ? 'Due on issue'
                  : `${review.profile.paymentDays} days to pay`}
              </dd>
            </div>
            <div>
              <dt>Tax treatment</dt>
              <dd>{taxLabels[review.input.taxTreatment]}</dd>
            </div>
          </dl>
          <h3>Invoice lines</h3>
          <ul className="crm-invoice-item-list">
            {review.lines.map((line, index) => (
              <li className="crm-invoice-review-item" key={index}>
                <span>
                  {line.description}
                  {line.minutes !== undefined && (
                    <small>{formatDuration(line.minutes)}</small>
                  )}
                </span>
                <strong>{money(line.amountCents)}</strong>
              </li>
            ))}
          </ul>
          <InvoiceTotals
            subtotal={review.subtotalCents}
            tax={review.input.taxTreatment}
            money={money}
          />
          <div className="crm-invoice-review-footer">
            <a
              className="crm-secondary"
              href={review.previewPath}
              target="_blank"
              rel="noreferrer"
            >
              Open printable draft
            </a>
            <button
              className="crm-secondary"
              type="button"
              disabled={busy || uncertain}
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
