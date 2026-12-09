"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, History, LoaderCircle, Search, ShieldCheck } from "lucide-react";
import { api, formatDateTime, label, parseDetails, statusTone } from "../_lib";

type CorrectionRow = {
  id: string;
  action: string;
  details: string | null;
  createdAt: string;
  user: { name: string } | null;
};

type Response = {
  rows: CorrectionRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

type Props = {
  refreshKey: number;
  models: Array<{ name: string }>;
};

function changesOf(details: Record<string, any> | null) {
  if (!details) return [] as Array<{ field: string; from: unknown; to: unknown }>;
  if (Array.isArray(details.changes)) {
    return details.changes as Array<{ field: string; from: unknown; to: unknown }>;
  }
  if (details.before && details.after) {
    return Object.keys({ ...details.before, ...details.after })
      .filter((key) => JSON.stringify(details.before[key]) !== JSON.stringify(details.after[key]) && !["updatedAt", "passwordHash"].includes(key))
      .slice(0, 30)
      .map((key) => ({ field: key, from: details.before[key], to: details.after[key] }));
  }
  return [];
}

const showValue = (value: unknown) => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
  return String(value);
};

export function Corrections({ refreshKey, models }: Props) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [model, setModel] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Response | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<Response>(`/corrections?page=${page}&pageSize=20&search=${encodeURIComponent(query)}&model=${encodeURIComponent(model)}`)
      .then((result) => active && setData(result))
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [page, query, model, refreshKey]);

  return (
    <div className="dp-page">
      <header className="dp-page-head">
        <div>
          <p className="dp-page-kicker">Audit history</p>
          <h1>Corrections</h1>
          <p className="dp-page-sub">Every developer edit, the reason given, and the exact before/after values.</p>
        </div>
      </header>

      <section className="dp-card">
        <div className="dp-toolbar">
          <div className="dp-search">
            <Search size={17} />
            <input placeholder="Search reason, invoice, developer…" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search corrections" />
          </div>
          <label className="dp-select-inline">
            Table
            <select value={model} onChange={(event) => { setModel(event.target.value); setPage(1); }}>
              <option value="">All tables</option>
              {models.map((entry) => <option key={entry.name} value={entry.name}>{label(entry.name)}</option>)}
            </select>
          </label>
          <span className="dp-toolbar-spacer" />
          <span className="dp-pill dp-pill-soft"><ShieldCheck size={13} /> {data ? data.total.toLocaleString() : "—"} tracked</span>
        </div>

        {error && <div className="dp-alert dp-alert-error dp-alert-inset">{error}</div>}

        <div className="dp-correction-list">
          {loading && !data ? (
            <div className="dp-loading"><LoaderCircle size={20} className="dp-spin" /> Loading history…</div>
          ) : data?.rows.length === 0 ? (
            <div className="dp-loading"><History size={20} /> No corrections recorded yet.</div>
          ) : data?.rows.map((row) => {
            const details = parseDetails(row.details);
            const changes = changesOf(details);
            const open = expanded === row.id;
            const title = details?.invoiceNumber
              ? `Invoice ${details.invoiceNumber}`
              : details?.model
                ? `${label(details.model)} ${details.id ? `· ${String(details.id).slice(0, 10)}…` : ""}`
                : row.action.replace(/_/g, " ");
            return (
              <article className={`dp-correction ${open ? "open" : ""}`} key={row.id}>
                <button className="dp-correction-head" onClick={() => setExpanded(open ? null : row.id)} aria-expanded={open}>
                  <span className={`dp-badge dp-badge-${statusTone(row.action)}`}>{row.action.replace(/_/g, " ").toLowerCase()}</span>
                  <span className="dp-correction-title">
                    <strong>{title}</strong>
                    <small>{details?.developer ? `Developer ${details.developer}` : row.user?.name ?? "Developer"} · {formatDateTime(row.createdAt)}</small>
                  </span>
                  <span className="dp-correction-meta">{details?.reason ? String(details.reason).slice(0, 70) : `${changes.length} field${changes.length === 1 ? "" : "s"} changed`}</span>
                  <ChevronDown size={16} className={open ? "dp-rotate" : ""} />
                </button>
                {open && (
                  <div className="dp-correction-body">
                    {details?.reason && <div className="dp-review-reason"><strong>Reason</strong><p>{details.reason}</p></div>}
                    {row.action === "CORRECT_PAYMENT" && (
                      <div className="dp-summary-strip dp-summary-strip-sm">
                        <div><span>Paid before</span><strong>{showValue(details?.paidBefore)}</strong></div>
                        <div><span>Paid after</span><strong>{showValue(details?.paidAfter)}</strong></div>
                        <div><span>Adjustment</span><strong>{showValue(details?.adjustment)}</strong></div>
                        <div><span>Method</span><strong>{showValue(details?.method)}</strong></div>
                      </div>
                    )}
                    {changes.length > 0 ? (
                      <div className="dp-diff-list">
                        {changes.map((change) => (
                          <div className="dp-diff" key={change.field}>
                            <strong>{label(change.field)}</strong>
                            <div>
                              <del>{showValue(change.from)}</del>
                              <span>→</span>
                              <ins>{showValue(change.to)}</ins>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : row.action === "CORRECT_PAYMENT" ? null : (
                      <p className="dp-muted">No field-level diff was stored for this older entry.</p>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>

        <footer className="dp-pagination">
          <span>{data ? `${data.total.toLocaleString()} correction${data.total === 1 ? "" : "s"}` : ""}</span>
          <div>
            <button className="dp-icon-btn" aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={16} /></button>
            <span>Page {data?.page ?? page} of {data?.pageCount ?? 1}</span>
            <button className="dp-icon-btn" aria-label="Next page" disabled={!data || page >= data.pageCount || loading} onClick={() => setPage((value) => value + 1)}><ChevronRight size={16} /></button>
          </div>
        </footer>
      </section>
    </div>
  );
}
