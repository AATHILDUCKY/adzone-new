"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  display,
  downloadCsv,
  formatDateTime,
  label,
  money,
  relatedLabel,
  statusTone,
  type Model,
  type Row,
} from "../_lib";

type RecordsResponse = {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  sort: string;
  order: "asc" | "desc";
};

type Props = {
  model: Model;
  refreshKey: number;
  initialSearch?: string;
  onOpenRecord: (recordId: string) => void;
};

const priorityColumns: Record<string, string[]> = {
  Sale: ["invoiceNumber", "customerId", "total", "paidAmount", "balance", "paymentMethod", "createdAt"],
  SaleItem: ["saleId", "productId", "quantity", "sellingPrice", "discount", "total"],
  SalePayment: ["saleId", "amount", "method", "balanceAfter", "receivedById", "createdAt"],
  Product: ["name", "sku", "currentStock", "unitType", "sellingPrice", "status", "createdAt"],
  Customer: ["name", "phone", "email", "address", "createdAt"],
  User: ["name", "email", "role", "status", "createdAt"],
  Supplier: ["name", "contactPerson", "phone", "email", "createdAt"],
  InventoryTransaction: ["productId", "transactionType", "quantity", "reason", "createdAt"],
  StockAlert: ["productId", "currentStock", "thresholdValue", "status", "createdAt"],
  SupplierSupplyItem: ["supplierId", "name", "createdAt"],
  SupplierSupplyRecord: ["supplierId", "itemName", "quantity", "unitPrice", "suppliedAt"],
  NotificationRecipient: ["name", "email", "isEnabled", "createdAt"],
  AuditLog: ["module", "action", "details", "createdAt"],
  BannerSizePreset: ["name", "width", "height", "isActive", "createdAt"],
  AppMeta: ["key", "value", "updatedAt"],
  Category: ["name", "description"],
};

const moneyFields = new Set(["total", "subtotal", "balance", "paidAmount", "amount", "sellingPrice", "buyingPrice", "designerCost", "discount", "unitCost", "price"]);
const badgeFields = /^(status|role|paymentMethod|method|transactionType|unitType|action|module)$/;
const dateFields = /^(createdAt|updatedAt|suppliedAt|resolvedAt|lastRestockDate|expiresAt)$/;

export function Explorer({ model, refreshKey, initialSearch = "", onOpenRecord }: Props) {
  const [search, setSearch] = useState(initialSearch);
  const [query, setQuery] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState(model.fields.some((field) => field.name === "createdAt") ? "createdAt" : model.fields.find((field) => field.isId)?.name ?? "id");
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [filterField, setFilterField] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [appliedFilter, setAppliedFilter] = useState<{ field: string; value: string }>({ field: "", value: "" });
  const [data, setData] = useState<RecordsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setSearch(initialSearch);
    setQuery(initialSearch);
    setPage(1);
  }, [initialSearch]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 320);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      search: query,
      sort,
      order,
    });
    if (appliedFilter.field) {
      params.set("filterField", appliedFilter.field);
      params.set("filterValue", appliedFilter.value);
    }
    api<RecordsResponse>(`/records/${model.name}?${params.toString()}`)
      .then((result) => active && setData(result))
      .catch((loadError) => active && setError(loadError.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [model.name, page, pageSize, query, sort, order, appliedFilter, refresh, refreshKey]);

  useEffect(() => {
    setSort(model.fields.some((field) => field.name === "createdAt") ? "createdAt" : model.fields.find((field) => field.isId)?.name ?? "id");
    setOrder("desc");
    setFilterField("");
    setFilterValue("");
    setAppliedFilter({ field: "", value: "" });
    setPage(1);
  }, [model.name]);

  const columns = useMemo(() => {
    const byName = new Map(model.fields.map((field) => [field.name, field]));
    const preferred = (priorityColumns[model.name] ?? []).map((name) => byName.get(name)).filter(Boolean) as typeof model.fields;
    if (preferred.length) return preferred;
    const fallback = model.fields.filter((field) => !field.isId).slice(0, 7);
    return fallback;
  }, [model]);

  const filterableFields = model.fields.filter((field) => !field.isId && ["String", "Int", "Float", "Boolean"].includes(field.type)).slice(0, 24);
  const sortableFields = model.fields.filter((field) => !["passwordHash"].includes(field.name));

  async function exportCsv() {
    setExporting(true);
    try {
      await downloadCsv(model.name, query);
      toast.success("CSV exported");
    } catch (exportError: any) {
      toast.error(exportError.message);
    } finally {
      setExporting(false);
    }
  }

  function cell(fieldName: string, type: string, row: Row) {
    const value = row.record[fieldName];
    if (value === null || value === undefined || value === "") return <span className="dp-muted">—</span>;
    if (relatedLabel[fieldName] && row.related?.[relatedLabel[fieldName]]) {
      return (
        <span className="dp-related">
          {row.related[relatedLabel[fieldName]]}
          <small>{String(value).slice(0, 10)}…</small>
        </span>
      );
    }
    if (moneyFields.has(fieldName)) return money(value);
    if (dateFields.test(fieldName) || type === "DateTime") return <span className="dp-nowrap">{formatDateTime(value)}</span>;
    if (badgeFields.test(fieldName)) return <span className={`dp-badge dp-badge-${statusTone(value)}`}>{String(value).replace(/_/g, " ")}</span>;
    if (typeof value === "boolean") return <span className={`dp-badge dp-badge-${value ? "green" : "slate"}`}>{value ? "Yes" : "No"}</span>;
    const text = display(value);
    return <span className="dp-clamp" title={text}>{text}</span>;
  }

  return (
    <div className="dp-page">
      <header className="dp-page-head">
        <div>
          <p className="dp-page-kicker">Database explorer</p>
          <h1>{label(model.name)}</h1>
          <p className="dp-page-sub">
            {model.count.toLocaleString()} records · {model.readOnly ? "protected system table" : `${model.fields.filter((field) => field.editable).length} editable fields`}
          </p>
        </div>
        <div className="dp-head-actions">
          {model.readOnly && <span className="dp-pill dp-pill-soft"><Lock size={13} /> Read only</span>}
          <button className="dp-btn" onClick={() => setRefresh((value) => value + 1)} disabled={loading}>
            <RefreshCw size={15} className={loading ? "dp-spin" : ""} /> Refresh
          </button>
          <button className="dp-btn" onClick={exportCsv} disabled={exporting}>
            {exporting ? <LoaderCircle size={15} className="dp-spin" /> : <Download size={15} />} Export
          </button>
        </div>
      </header>

      {model.readOnly && <div className="dp-alert dp-alert-info"><ShieldCheck size={15} /> {model.readOnlyReason ?? "This table is read-only."}</div>}
      {error && <div className="dp-alert dp-alert-error">{error}</div>}

      <section className="dp-card">
        <div className="dp-toolbar dp-toolbar-wrap">
          <div className="dp-search">
            <Search size={17} />
            <input placeholder="Search every text field…" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search records" />
            {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={14} /></button>}
          </div>

          <div className="dp-filter">
            <SlidersHorizontal size={15} />
            <select value={filterField} onChange={(event) => { setFilterField(event.target.value); if (!event.target.value) { setAppliedFilter({ field: "", value: "" }); setFilterValue(""); } }} aria-label="Filter field">
              <option value="">No filter</option>
              {filterableFields.map((field) => <option key={field.name} value={field.name}>{label(field.name)}</option>)}
            </select>
            {filterField && (
              <>
                <input value={filterValue} onChange={(event) => setFilterValue(event.target.value)} placeholder="Value" aria-label="Filter value" />
                <button className="dp-btn dp-btn-sm" onClick={() => { setAppliedFilter({ field: filterField, value: filterValue }); setPage(1); }}>Apply</button>
              </>
            )}
          </div>

          <span className="dp-toolbar-spacer" />

          <label className="dp-select-inline">
            Sort
            <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}>
              {sortableFields.map((field) => <option key={field.name} value={field.name}>{label(field.name)}</option>)}
            </select>
          </label>
          <button className="dp-icon-btn" aria-label={order === "desc" ? "Sort ascending" : "Sort descending"} onClick={() => setOrder((value) => (value === "desc" ? "asc" : "desc"))}>
            {order === "desc" ? <ArrowDownWideNarrow size={17} /> : <ArrowUpWideNarrow size={17} />}
          </button>
          <label className="dp-select-inline">
            Rows
            <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
        </div>

        <div className="dp-table-wrap dp-table-tall">
          <table className="dp-table dp-table-airy">
            <thead>
              <tr>
                {columns.map((field) => <th key={field.name}>{label(field.name)}</th>)}
                <th><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr><td colSpan={columns.length + 1}><div className="dp-loading"><LoaderCircle size={20} className="dp-spin" /> Reading {label(model.name).toLowerCase()}…</div></td></tr>
              ) : data?.rows.length === 0 ? (
                <tr><td colSpan={columns.length + 1}><div className="dp-loading">No records match. Try a different search or filter.</div></td></tr>
              ) : data?.rows.map((row) => (
                <tr key={String(row.record[model.fields.find((field) => field.isId)?.name ?? "id"])} onClick={() => onOpenRecord(String(row.record[model.fields.find((field) => field.isId)?.name ?? "id"]))}>
                  {columns.map((field) => <td key={field.name}>{cell(field.name, field.type, row)}</td>)}
                  <td><ChevronRight size={16} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className="dp-pagination">
          <span>
            {data && data.total > 0
              ? `${(data.page - 1) * data.pageSize + 1}–${Math.min(data.page * data.pageSize, data.total)} of ${data.total.toLocaleString()}`
              : "0 records"}
            {query && ` · “${query}”`}
          </span>
          <div>
            <button className="dp-icon-btn" aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={16} /></button>
            <span>Page {data?.page ?? page} of {data?.pageCount ?? 1}</span>
            <button className="dp-icon-btn" aria-label="Next page" disabled={!data || page >= data.pageCount || loading} onClick={() => setPage((value) => value + 1)}><ChevronRight size={16} /></button>
          </div>
        </footer>
      </section>

      {model.name === "Sale" && (
        <p className="dp-note"><ShieldCheck size={13} /> Open an invoice to correct totals, or use “Fix a payment” for the receipt amount. Payment and stock ledgers stay append-only.</p>
      )}
      {model.name === "Product" && (
        <p className="dp-note"><ShieldCheck size={13} /> Open a product to correct stock, prices or reorder thresholds. Stock changes create an adjustment movement.</p>
      )}
    </div>
  );
}
