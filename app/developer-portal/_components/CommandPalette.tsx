"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Database, LoaderCircle, Package, ReceiptText, Search, Users, Wallet, X } from "lucide-react";
import { api, money, outstandingOf, type Model } from "../_lib";

type SearchResponse = {
  query: string;
  sales: Array<{ id: string; invoiceNumber: string; total: number; paidAmount: number; balance: number; createdAt: string; customer: { name: string } | null }>;
  customers: Array<{ id: string; name: string; phone: string | null; email: string | null }>;
  products: Array<{ id: string; name: string; sku: string; currentStock: number; unitType: string }>;
  users: Array<{ id: string; name: string; email: string; role: string }>;
};

type Props = {
  open: boolean;
  models: Model[];
  onClose: () => void;
  onOpenSale: (saleId: string) => void;
  onOpenTable: (model: string, search: string) => void;
};

export function CommandPalette({ open, models, onClose, onOpenSale, onOpenTable }: Props) {
  const [query, setQuery] = useState("");
  const [data, setData] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setData(null);
    setError("");
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setData(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    const timer = setTimeout(() => {
      api<SearchResponse>(`/search?q=${encodeURIComponent(trimmed)}`)
        .then((result) => active && setData(result))
        .catch((searchError) => active && setError(searchError.message))
        .finally(() => active && setLoading(false));
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, open]);

  const matchingTables = useMemo(
    () => models.filter((model) => model.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 6),
    [models, query],
  );

  if (!open) return null;

  return (
    <div className="dp-overlay dp-overlay-top" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="dp-palette" role="dialog" aria-modal="true" aria-label="Search the database">
        <div className="dp-palette-input">
          {loading ? <LoaderCircle size={18} className="dp-spin" /> : <Search size={18} />}
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search invoice, customer, phone, product, staff or table…"
            aria-label="Search"
          />
          <button className="dp-icon-btn" onClick={onClose} aria-label="Close search"><X size={17} /></button>
        </div>

        <div className="dp-palette-body">
          {error && <div className="dp-alert dp-alert-error">{error}</div>}

          {!query.trim() && (
            <div className="dp-palette-empty">
              <p>Type at least two characters to search the live database.</p>
              <div className="dp-palette-hints">
                <span>Try an invoice number</span>
                <span>A customer phone</span>
                <span>A product SKU</span>
              </div>
            </div>
          )}

          {query.trim() && !loading && data && (
            <>
              {data.sales.length > 0 && (
                <div className="dp-palette-group">
                  <p className="dp-palette-label"><ReceiptText size={13} /> Sales</p>
                  {data.sales.map((sale) => (
                    <button key={sale.id} className="dp-palette-row" onClick={() => { onOpenSale(sale.id); onClose(); }}>
                      <span className="dp-palette-row-main">
                        <strong>{sale.invoiceNumber}</strong>
                        <small>{sale.customer?.name ?? "Walk-in customer"}</small>
                      </span>
                      <span className={sale.balance < 0 ? "dp-amount-due" : "dp-text-green"}>
                        {sale.balance < 0 ? `${money(outstandingOf(sale))} due` : money(sale.total)}
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}

              {data.customers.length > 0 && (
                <div className="dp-palette-group">
                  <p className="dp-palette-label"><Users size={13} /> Customers</p>
                  {data.customers.map((customer) => (
                    <button key={customer.id} className="dp-palette-row" onClick={() => { onOpenTable("Customer", customer.name); onClose(); }}>
                      <span className="dp-palette-row-main">
                        <strong>{customer.name}</strong>
                        <small>{customer.phone ?? customer.email ?? "No contact details"}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}

              {data.products.length > 0 && (
                <div className="dp-palette-group">
                  <p className="dp-palette-label"><Package size={13} /> Products</p>
                  {data.products.map((product) => (
                    <button key={product.id} className="dp-palette-row" onClick={() => { onOpenTable("Product", product.sku || product.name); onClose(); }}>
                      <span className="dp-palette-row-main">
                        <strong>{product.name}</strong>
                        <small>{product.sku} · {product.currentStock} {product.unitType.toLowerCase()}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}

              {data.users.length > 0 && (
                <div className="dp-palette-group">
                  <p className="dp-palette-label"><Wallet size={13} /> Staff</p>
                  {data.users.map((user) => (
                    <button key={user.id} className="dp-palette-row" onClick={() => { onOpenTable("User", user.email); onClose(); }}>
                      <span className="dp-palette-row-main">
                        <strong>{user.name}</strong>
                        <small>{user.email} · {user.role.replace(/_/g, " ")}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}

              {matchingTables.length > 0 && (
                <div className="dp-palette-group">
                  <p className="dp-palette-label"><Database size={13} /> Tables</p>
                  {matchingTables.map((model) => (
                    <button key={model.name} className="dp-palette-row" onClick={() => { onOpenTable(model.name, ""); onClose(); }}>
                      <span className="dp-palette-row-main">
                        <strong>{model.name.replace(/([a-z])([A-Z])/g, "$1 $2")}</strong>
                        <small>{model.count.toLocaleString()} records</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}

              {data.sales.length + data.customers.length + data.products.length + data.users.length + matchingTables.length === 0 && (
                <div className="dp-palette-empty"><p>Nothing matched “{query}”. Try a shorter search or open a table directly.</p></div>
              )}
            </>
          )}
        </div>

        <footer className="dp-palette-foot">
          <span><kbd>Esc</kbd> to close</span>
          <span><kbd>⌘</kbd> <kbd>K</kbd> anywhere to search</span>
        </footer>
      </section>
    </div>
  );
}
