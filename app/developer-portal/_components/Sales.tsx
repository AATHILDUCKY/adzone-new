"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, LoaderCircle, ReceiptText, Search, Wallet, Wrench } from "lucide-react";
import { api, formatDateTime, money, outstandingOf, type SaleSummary } from "../_lib";

type SalesResponse = {
  rows: SaleSummary[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  summary: { total: number; paid: number; outstanding: number };
};

type Props = {
  refreshKey: number;
  initialStatus?: "all" | "unpaid" | "paid";
  onOpenSale: (saleId: string) => void;
  onFixPayment: (saleId: string) => void;
};

export function Sales({ refreshKey, initialStatus = "all", onOpenSale, onFixPayment }: Props) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(initialStatus);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<SalesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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
    api<SalesResponse>(`/sales?search=${encodeURIComponent(query)}&status=${status === "all" ? "" : status}&page=${page}&pageSize=${pageSize}`)
      .then((result) => active && setData(result))
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [query, status, page, pageSize, refreshKey]);

  return (
    <div className="dp-page">
      <header className="dp-page-head">
        <div>
          <p className="dp-page-kicker">Sales &amp; receipts</p>
          <h1>Fix a payment</h1>
          <p className="dp-page-sub">Search the invoice, compare what was received, and reconcile it with a full audit trail.</p>
        </div>
      </header>

      <section className="dp-stat-grid dp-stat-grid-three">
        <article className="dp-stat-card">
          <div className="dp-stat-icon dp-icon-green"><ReceiptText size={20} /></div>
          <p>Invoiced {status === "unpaid" ? "· unpaid" : ""}</p>
          <strong>{data ? money(data.summary.total) : "—"}</strong>
          <span>{data ? `${data.total.toLocaleString()} matching invoice${data.total === 1 ? "" : "s"}` : "Loading…"}</span>
        </article>
        <article className="dp-stat-card">
          <div className="dp-stat-icon"><Wallet size={20} /></div>
          <p>Recorded as paid</p>
          <strong>{data ? money(data.summary.paid) : "—"}</strong>
          <span>Across the current filter</span>
        </article>
        <article className="dp-stat-card">
          <div className="dp-stat-icon dp-icon-amber"><Wrench size={20} /></div>
          <p>Still outstanding</p>
          <strong>{data ? money(data.summary.outstanding) : "—"}</strong>
          <span>Money customers still owe</span>
        </article>
      </section>

      <section className="dp-card">
        <div className="dp-toolbar">
          <div className="dp-search">
            <Search size={17} />
            <input
              placeholder="Invoice number, customer name, cashier…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search invoices"
            />
          </div>
          <div className="dp-segmented dp-segmented-sm">
            {([["all", "All"], ["unpaid", "Unpaid"], ["paid", "Paid"]] as const).map(([value, text]) => (
              <button key={value} className={status === value ? "active" : ""} onClick={() => { setStatus(value); setPage(1); }}>{text}</button>
            ))}
          </div>
          <span className="dp-toolbar-spacer" />
          <label className="dp-select-inline">
            Rows
            <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>

        {error && <div className="dp-alert dp-alert-error dp-alert-inset">{error}</div>}

        <div className="dp-table-wrap">
          <table className="dp-table dp-table-airy">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Paid</th>
                <th>Outstanding</th>
                <th>Method</th>
                <th>Date</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr><td colSpan={8}><div className="dp-loading"><LoaderCircle size={20} className="dp-spin" /> Loading invoices…</div></td></tr>
              ) : data?.rows.length === 0 ? (
                <tr><td colSpan={8}><div className="dp-loading">No invoices match this search.</div></td></tr>
              ) : data?.rows.map((sale) => {
                const due = outstandingOf(sale);
                return (
                  <tr key={sale.id} onClick={() => onOpenSale(sale.id)}>
                    <td><span className="dp-mono">{sale.invoiceNumber}</span></td>
                    <td>
                      <strong className="dp-cell-strong">{sale.customer?.name ?? "Walk-in customer"}</strong>
                      <small className="dp-cell-sub">Cashier {sale.cashier?.name ?? "—"}</small>
                    </td>
                    <td>{money(sale.total)}</td>
                    <td>{money(sale.paidAmount)}</td>
                    <td>{due > 0 ? <span className="dp-amount-due">{money(due)}</span> : <span className="dp-badge dp-badge-green">Settled</span>}</td>
                    <td><span className={`dp-badge dp-badge-${sale.paymentMethod === "CREDIT" ? "amber" : "slate"}`}>{sale.paymentMethod}</span></td>
                    <td className="dp-muted">{formatDateTime(sale.createdAt)}</td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <button className="dp-btn dp-btn-sm" onClick={() => onFixPayment(sale.id)}>
                        <Wrench size={14} /> Fix
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="dp-pagination">
          <span>
            {data && data.total > 0
              ? `${(data.page - 1) * data.pageSize + 1}–${Math.min(data.page * data.pageSize, data.total)} of ${data.total.toLocaleString()}`
              : "0 invoices"}
          </span>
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
