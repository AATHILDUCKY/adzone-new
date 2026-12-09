"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardCopy,
  LoaderCircle,
  Lock,
  Search,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  display,
  formatDateTime,
  label,
  money,
  statusTone,
  toInputDateTime,
  type Model,
  type Row,
  type SalePayment,
} from "../_lib";

type Detail = Row & {
  context: {
    sale?: {
      id: string;
      invoiceNumber: string;
      total: number;
      paidAmount: number;
      balance: number;
      paymentMethod: string;
      createdAt: string;
      customer: { name: string } | null;
      cashier: { name: string } | null;
      items: Array<{
        id: string;
        quantity: number;
        width: number | null;
        height: number | null;
        sellingPrice: number;
        designerCost: number | null;
        discount: number;
        total: number;
        product: { name: string; sku: string; unitType: string };
      }>;
      payments: SalePayment[];
    } | null;
    stockValue?: number;
    recentMovements?: Array<{
      id: string;
      transactionType: string;
      quantity: number;
      reason: string | null;
      performedBy: string | null;
      createdAt: string;
    }>;
  } | null;
};

type Props = {
  model: Model;
  recordId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  onFixPayment: (saleId: string) => void;
};

const moneyFields = new Set(["total", "subtotal", "balance", "paidAmount", "amount", "sellingPrice", "buyingPrice", "designerCost", "discount", "unitCost", "price", "stockValue"]);
const longTextFields = /description|notes|address|details|reason|terms|message|url|logo|footer|header/i;

type Options = {
  customers: Array<{ id: string; name: string; phone: string | null }>;
  users: Array<{ id: string; name: string; role: string; status: string }>;
  products: Array<{ id: string; name: string; sku: string; unitType: string }>;
  suppliers: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string }>;
};

const foreignKeys: Record<string, { source: keyof Options; render: (option: any) => string }> = {
  customerId: { source: "customers", render: (option) => option.phone ? `${option.name} · ${option.phone}` : option.name },
  cashierId: { source: "users", render: (option) => `${option.name} · ${option.role.replace(/_/g, " ").toLowerCase()}` },
  receivedById: { source: "users", render: (option) => `${option.name} · ${option.role.replace(/_/g, " ").toLowerCase()}` },
  productId: { source: "products", render: (option) => `${option.name} · ${option.sku}` },
  materialId: { source: "products", render: (option) => `${option.name} · ${option.sku}` },
  supplierId: { source: "suppliers", render: (option) => option.name },
  categoryId: { source: "categories", render: (option) => option.name },
};

function show(fieldName: string, type: string, value: unknown) {
  if (moneyFields.has(fieldName) && value !== null && value !== undefined) return money(value);
  return display(value, type);
}

export function RecordDrawer({ model, recordId, onClose, onSaved, onFixPayment }: Props) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fieldSearch, setFieldSearch] = useState("");
  const [showLocked, setShowLocked] = useState(false);
  const [copied, setCopied] = useState(false);
  const [options, setOptions] = useState<Options | null>(null);

  const idField = model.fields.find((field) => field.isId)?.name ?? "id";

  useEffect(() => {
    if (!model.fields.some((field) => field.editable && foreignKeys[field.name])) return;
    let active = true;
    api<Options>("/options")
      .then((result) => active && setOptions(result))
      .catch(() => {
        // Text inputs remain available if the option list cannot load.
      });
    return () => {
      active = false;
    };
  }, [model]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<Detail>(`/records/${model.name}/${encodeURIComponent(recordId)}`)
      .then((result) => {
        if (!active) return;
        setDetail(result);
        setDraft({ ...result.record });
      })
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [model.name, recordId]);

  const changes = useMemo(() => {
    if (!detail) return {} as Record<string, any>;
    return Object.fromEntries(
      model.fields
        .filter((field) => field.editable)
        .filter((field) => {
          const before = detail.record[field.name] ?? null;
          const after = draft[field.name] ?? null;
          if (before instanceof Date || after instanceof Date) return new Date(before).getTime() !== new Date(after).getTime();
          return before !== after;
        })
        .map((field) => [field.name, draft[field.name] ?? null]),
    );
  }, [detail, draft, model.fields]);

  const changeCount = Object.keys(changes).length;

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) tryClose();
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && changeCount > 0) {
        event.preventDefault();
        if (review) void save();
        else setReview(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  function tryClose() {
    if (changeCount > 0 && !window.confirm("Discard your unsaved changes?")) return;
    onClose();
  }

  async function save() {
    if (!detail || changeCount === 0) return;
    setBusy(true);
    setError("");
    try {
      await api(`/records/${model.name}/${encodeURIComponent(recordId)}`, {
        method: "PATCH",
        body: JSON.stringify({ changes, revision: detail.revision, reason }),
      });
      onSaved("Correction saved. Every connected POS view now reads the updated record.");
      toast.success("Correction saved");
    } catch (saveError: any) {
      setError(saveError.message);
      setReview(false);
    } finally {
      setBusy(false);
    }
  }

  const sale = detail?.context?.sale ?? null;
  const filteredFields = model.fields.filter((field) => !fieldSearch || label(field.name).toLowerCase().includes(fieldSearch.toLowerCase()));
  const editableFields = filteredFields.filter((field) => field.editable);
  const lockedFields = filteredFields.filter((field) => !field.editable);
  const stockSensitive = model.name === "SaleItem" && ["quantity", "width", "height"].some((name) => name in changes);
  const anyStockEdit = (model.name === "Product" && "currentStock" in changes) || stockSensitive;

  return (
    <div className="dp-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && tryClose()}>
      <aside className="dp-drawer" role="dialog" aria-modal="true" aria-labelledby="dp-drawer-title">
        <header className="dp-drawer-head">
          <div className="dp-drawer-title">
            <p className="dp-kicker dp-kicker-dark">{model.readOnly ? "Protected record" : review ? "Review correction" : "Record editor"}</p>
            <h2 id="dp-drawer-title">{label(model.name)}</h2>
            <button
              className="dp-id-copy"
              title="Copy record ID"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(String(recordId));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                } catch {
                  toast.error("Could not copy the ID");
                }
              }}
            >
              <span className="dp-mono">{recordId}</span>
              {copied ? <Check size={13} /> : <ClipboardCopy size={13} />}
            </button>
          </div>
          <button className="dp-icon-btn" aria-label="Close editor" disabled={busy} onClick={tryClose}><X size={21} /></button>
        </header>

        <div className="dp-drawer-body">
          {error && <div className="dp-alert dp-alert-error">{error}</div>}
          {loading && <div className="dp-skeleton dp-skeleton-rows" />}

          {!loading && detail && review && (
            <div className="dp-review">
              <p className="dp-page-sub">These changes will be written to the live POS database inside a single transaction.</p>
              <div className="dp-diff-list">
                {model.fields.filter((field) => field.name in changes).map((field) => (
                  <div className="dp-diff" key={field.name}>
                    <strong>{label(field.name)}</strong>
                    <div>
                      <del>{show(field.name, field.type, detail.record[field.name])}</del>
                      <ArrowRight size={14} />
                      <ins>{show(field.name, field.type, changes[field.name])}</ins>
                    </div>
                  </div>
                ))}
              </div>
              <div className="dp-review-reason">
                <strong>Reason on record</strong>
                <p>{reason}</p>
                <small>Saved with your developer username in the audit history.</small>
              </div>
              {anyStockEdit && (
                <p className="dp-hint"><AlertTriangle size={14} /> Changing quantity or stock also writes an inventory adjustment so stock stays truthful.</p>
              )}
            </div>
          )}

          {!loading && detail && !review && (
            <>
              {model.readOnly && (
                <div className="dp-alert dp-alert-info">
                  <Lock size={15} /> {model.readOnlyReason ?? "This table is read-only."}
                </div>
              )}

              {sale && (
                <section className="dp-sale-context">
                  <div className="dp-context-head">
                    <div>
                      <strong>{sale.invoiceNumber}</strong>
                      <span>{sale.customer?.name ?? "Walk-in customer"} · {formatDateTime(sale.createdAt)}</span>
                    </div>
                    <div className={`dp-context-balance ${sale.balance < 0 ? "dp-text-amber" : "dp-text-green"}`}>
                      <span>{sale.balance < 0 ? "Outstanding" : sale.balance > 0 ? "Overpaid" : "Settled"}</span>
                      <strong>{money(Math.abs(sale.balance))}</strong>
                    </div>
                  </div>
                  <div className="dp-sale-figures">
                    <div><span>Total</span><strong>{money(sale.total)}</strong></div>
                    <div><span>Paid</span><strong>{money(sale.paidAmount)}</strong></div>
                    <div><span>Items</span><strong>{sale.items.length}</strong></div>
                    <div><span>Method</span><strong>{sale.paymentMethod}</strong></div>
                  </div>
                  {!model.readOnly && (
                    <button className="dp-btn dp-btn-sm" onClick={() => onFixPayment(sale.id)}>
                      <Wrench size={14} /> Fix this payment instead
                    </button>
                  )}
                  <details className="dp-payments" open={sale.balance < 0}>
                    <summary>Payment ledger <span>{sale.payments.length} entries</span></summary>
                    <div>
                      {sale.payments.length === 0 && <p className="dp-muted">No individual receipts recorded for this sale.</p>}
                      {sale.payments.map((payment) => (
                        <div className="dp-payment-row" key={payment.id}>
                          <span className={`dp-badge dp-badge-${payment.amount < 0 ? "violet" : statusTone(payment.method)}`}>{payment.method}</span>
                          <strong className={payment.amount < 0 ? "dp-text-violet" : ""}>
                            {payment.amount > 0 ? "+" : "−"}{money(Math.abs(payment.amount))}
                          </strong>
                          <span>{payment.receivedBy?.name ?? "—"}</span>
                          <time>{formatDateTime(payment.createdAt)}</time>
                        </div>
                      ))}
                    </div>
                  </details>
                  {sale.items.length > 0 && (
                    <details className="dp-payments">
                      <summary>Line items <span>{sale.items.length}</span></summary>
                      <div>
                        {sale.items.map((item) => (
                          <div className="dp-payment-row dp-line-row" key={item.id}>
                            <strong>{item.product.name}</strong>
                            <span>{item.quantity} × {money(item.sellingPrice)}</span>
                            <span>{money(item.total)}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </section>
              )}

              {model.name === "Product" && detail.context?.recentMovements && (
                <section className="dp-sale-context">
                  <div className="dp-sale-figures">
                    <div><span>Stock value</span><strong>{money(detail.context.stockValue ?? 0)}</strong></div>
                    <div><span>Recent movements</span><strong>{detail.context.recentMovements.length}</strong></div>
                  </div>
                  <details className="dp-payments">
                    <summary>Recent stock movements</summary>
                    <div>
                      {detail.context.recentMovements.map((movement) => (
                        <div className="dp-payment-row dp-line-row" key={movement.id}>
                          <span className={`dp-badge dp-badge-${statusTone(movement.transactionType)}`}>{movement.transactionType.replace(/_/g, " ")}</span>
                          <strong>{movement.quantity}</strong>
                          <span>{movement.reason ?? movement.performedBy ?? "—"}</span>
                          <time>{formatDateTime(movement.createdAt)}</time>
                        </div>
                      ))}
                    </div>
                  </details>
                </section>
              )}

              {!model.readOnly && (
                <>
                  {editableFields.length > 6 && (
                    <div className="dp-search dp-search-compact">
                      <Search size={15} />
                      <input placeholder="Find a field…" value={fieldSearch} onChange={(event) => setFieldSearch(event.target.value)} aria-label="Find a field" />
                    </div>
                  )}
                  <div className="dp-fields">
                    {editableFields.map((field) => {
                      const value = draft[field.name];
                      const options = field.options ?? [];
                      const isLong = longTextFields.test(field.name);
                      return (
                        <label key={field.name} className={`dp-field ${isLong ? "dp-field-wide" : ""}`}>
                          <span className="dp-field-label">
                            {label(field.name)}
                            {field.required && <em>*</em>}
                          </span>
                          {options.length > 0 ? (
                            <select
                              value={value ?? ""}
                              onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value }))}
                            >
                              {!field.required && <option value="">Not set</option>}
                              {value && !options.includes(value) && <option value={value}>{String(value)}</option>}
                              {options.map((option) => <option key={option} value={option}>{option}</option>)}
                            </select>
                          ) : foreignKeys[field.name] ? (
                            <select
                              value={value ?? ""}
                              onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value || null }))}
                            >
                              {!field.required && <option value="">Not set</option>}
                              {value && !(options?.[foreignKeys[field.name].source] ?? []).some((option: any) => option.id === value) && (
                                <option value={value}>{field.required ? String(value) : `Current · ${String(value).slice(0, 18)}…`}</option>
                              )}
                              {(options?.[foreignKeys[field.name].source] ?? []).map((option: any) => (
                                <option key={option.id} value={option.id}>{foreignKeys[field.name].render(option)}</option>
                              ))}
                            </select>
                          ) : field.type === "Boolean" ? (
                            <div className="dp-segmented dp-segmented-sm">
                              {[[true, "Yes"], [false, "No"]].map(([option, text]) => (
                                <button
                                  type="button"
                                  key={String(option)}
                                  className={Boolean(value) === option ? "active" : ""}
                                  onClick={() => setDraft((current) => ({ ...current, [field.name]: option }))}
                                >{text as string}</button>
                              ))}
                            </div>
                          ) : field.type === "DateTime" ? (
                            <input
                              type="datetime-local"
                              value={toInputDateTime(value)}
                              onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value }))}
                            />
                          ) : field.type === "Float" || field.type === "Int" ? (
                            <input
                              type="number"
                              step={field.type === "Int" ? 1 : "any"}
                              min={0}
                              value={value ?? ""}
                              onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value === "" ? "" : Number(event.target.value) }))}
                            />
                          ) : isLong ? (
                            <textarea
                              rows={3}
                              value={value ?? ""}
                              onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value }))}
                            />
                          ) : (
                            <input
                              type="text"
                              value={value ?? ""}
                              onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value }))}
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>

                  {stockSensitive && (
                    <p className="dp-hint"><AlertTriangle size={14} /> This line's quantity/measurement is changing. Stock is reconciled automatically.</p>
                  )}
                  {model.name === "Product" && "currentStock" in changes && (
                    <p className="dp-hint"><AlertTriangle size={14} /> Changing stock writes an ADJUSTMENT movement with your reason.</p>
                  )}

                  <label className="dp-label dp-reason-input">
                    Reason for this correction
                    <textarea
                      rows={3}
                      maxLength={1000}
                      placeholder="Explain what was wrong and what you changed…"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    />
                    <small>{reason.trim().length}/8 characters minimum · stored in the audit log</small>
                  </label>

                  {lockedFields.length > 0 && (
                    <div className="dp-locked">
                      <button className="dp-locked-toggle" onClick={() => setShowLocked((value) => !value)}>
                        <ShieldCheck size={15} />
                        {lockedFields.length} system-managed fields
                        <ChevronDown size={15} className={showLocked ? "dp-rotate" : ""} />
                      </button>
                      {showLocked && (
                        <div className="dp-locked-grid">
                          {lockedFields.map((field) => (
                            <div key={field.name}>
                              <span>{label(field.name)}</span>
                              <strong>{show(field.name, field.type, detail.record[field.name])}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {model.readOnly && (
                <div className="dp-fields dp-fields-readonly">
                  {model.fields.filter((field) => field.name !== "id").map((field) => (
                    <div className="dp-field" key={field.name}>
                      <span className="dp-field-label">{label(field.name)}</span>
                      <div className="dp-readonly-value">{show(field.name, field.type, detail.record[field.name])}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <footer className="dp-drawer-foot">
          <div className="dp-foot-meta">
            {!model.readOnly && <span>{changeCount > 0 ? `${changeCount} unsaved change${changeCount === 1 ? "" : "s"}` : "No changes yet"}</span>}
            <span><ShieldCheck size={13} /> Audited</span>
          </div>
          <div className="dp-foot-actions">
            <button className="dp-btn" disabled={busy} onClick={review ? () => setReview(false) : tryClose}>
              {review ? "Back to editing" : "Cancel"}
            </button>
            {!model.readOnly && (
              <button
                className="dp-btn dp-btn-primary"
                disabled={busy || changeCount === 0 || (review && reason.trim().length < 8)}
                onClick={() => (review ? void save() : setReview(true))}
              >
                {busy ? <LoaderCircle size={16} className="dp-spin" /> : <Check size={16} />}
                {busy ? "Saving…" : review ? "Apply correction" : `Review ${changeCount || ""} change${changeCount === 1 ? "" : "s"}`}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  );
}
