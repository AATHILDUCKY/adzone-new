"use client";

import { useEffect, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import {
  ArrowUpRight,
  Banknote,
  ChevronRight,
  CircleDollarSign,
  History,
  LoaderCircle,
  PackageX,
  ReceiptText,
  Search,
  ShieldCheck,
  TrendingUp,
  Wallet,
  Wrench,
} from "lucide-react";
import {
  api,
  compactMoney,
  formatDateTime,
  money,
  outstandingOf,
  relativeTime,
  statusTone,
  type Model,
  type Session,
} from "../_lib";

type DashboardData = {
  stats: {
    salesToday: number;
    revenueToday: number;
    collectedToday: number;
    outstandingAmount: number;
    outstandingCount: number;
    salesThisMonth: number;
    revenueThisMonth: number;
    customers: number;
    products: number;
    corrections: number;
  };
  revenueTrend: Array<{ date: string; label: string; revenue: number; orders: number }>;
  recentSales: Array<{
    id: string;
    invoiceNumber: string;
    total: number;
    paidAmount: number;
    balance: number;
    paymentMethod: string;
    createdAt: string;
    customer: { name: string } | null;
    cashier: { name: string } | null;
  }>;
  unpaidSales: Array<{
    id: string;
    invoiceNumber: string;
    total: number;
    paidAmount: number;
    balance: number;
    createdAt: string;
    customer: { name: string } | null;
  }>;
  lowStock: Array<{ id: string; name: string; sku: string; currentStock: number; minimumStockThreshold: number; unitType: string }>;
  recentCorrections: Array<{ id: string; action: string; details: string | null; createdAt: string }>;
};

type Props = {
  session: Session;
  models: Model[];
  onNavigate: (view: "sales" | "corrections" | "table", model?: string) => void;
  onOpenSale: (saleId: string) => void;
  onFixPayment: (saleId: string) => void;
  onOpenPalette: () => void;
};

const greeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

export function Dashboard({ session, models, onNavigate, onOpenSale, onFixPayment, onOpenPalette }: Props) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    api<DashboardData>("/dashboard")
      .then((result) => active && setData(result))
      .catch((loadError) => active && setError(loadError.message));
    return () => {
      active = false;
    };
  }, [refresh]);

  const stats = data?.stats;
  const chartMax = Math.max(1, ...(data?.revenueTrend.map((point) => point.revenue) ?? [0]));

  return (
    <div className="dp-page">
      <header className="dp-page-head">
        <div>
          <p className="dp-page-kicker">{greeting()}, {session.name.split(" ")[0]}</p>
          <h1>Business overview</h1>
          <p className="dp-page-sub">
            {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            {" · "}Live records from your POS database
          </p>
        </div>
        <div className="dp-head-actions">
          <button className="dp-btn" onClick={() => setRefresh((value) => value + 1)} disabled={!data}>
            {data ? <History size={16} /> : <LoaderCircle size={16} className="dp-spin" />} Refresh
          </button>
          <button className="dp-btn dp-btn-primary" onClick={() => onNavigate("sales")}>
            <Wrench size={16} /> Fix a payment
          </button>
        </div>
      </header>

      {error && <div className="dp-alert dp-alert-error">{error}</div>}

      <section className="dp-stat-grid">
        <article className="dp-stat-card dp-stat-accent">
          <div className="dp-stat-icon"><Banknote size={20} /></div>
          <p>Revenue today</p>
          <strong>{stats ? money(stats.revenueToday) : "—"}</strong>
          <span>{stats ? `${stats.salesToday} sale${stats.salesToday === 1 ? "" : "s"} · ${money(stats.collectedToday)} collected` : "Loading…"}</span>
        </article>
        <article className="dp-stat-card">
          <div className="dp-stat-icon dp-icon-amber"><Wallet size={20} /></div>
          <p>Outstanding from customers</p>
          <strong>{stats ? money(stats.outstandingAmount) : "—"}</strong>
          <span>{stats ? `${stats.outstandingCount} unpaid invoice${stats.outstandingCount === 1 ? "" : "s"}` : "Loading…"}</span>
        </article>
        <article className="dp-stat-card">
          <div className="dp-stat-icon dp-icon-green"><TrendingUp size={20} /></div>
          <p>This month</p>
          <strong>{stats ? money(stats.revenueThisMonth) : "—"}</strong>
          <span>{stats ? `${stats.salesThisMonth} sales recorded` : "Loading…"}</span>
        </article>
        <article className="dp-stat-card">
          <div className="dp-stat-icon dp-icon-violet"><ShieldCheck size={20} /></div>
          <p>Developer corrections</p>
          <strong>{stats ? stats.corrections.toLocaleString() : "—"}</strong>
          <span>Every edit keeps a before &amp; after trail</span>
        </article>
      </section>

      <div className="dp-dashboard-grid">
        <section className="dp-card dp-chart-card">
          <header className="dp-card-head">
            <div>
              <h2>Revenue, last 14 days</h2>
              <p>Daily sales totals from the live database</p>
            </div>
            <span className="dp-pill dp-pill-soft"><CircleDollarSign size={13} /> {compactMoney((data?.revenueTrend ?? []).reduce((sum, point) => sum + point.revenue, 0))}</span>
          </header>
          <div className="dp-chart">
            {!data ? (
              <div className="dp-skeleton dp-skeleton-chart" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.revenueTrend} margin={{ top: 10, right: 6, left: 6, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revenue-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6d6cf6" stopOpacity={0.32} />
                      <stop offset="100%" stopColor="#6d6cf6" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "#8b90a5", fontSize: 10 }}
                    interval={1}
                    dy={8}
                  />
                  <Tooltip
                    cursor={{ stroke: "#c7cbf0", strokeDasharray: "4 4" }}
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid #e5e7f2",
                      boxShadow: "0 12px 30px rgba(31, 36, 66, .12)",
                      fontSize: 12,
                    }}
                    formatter={(value: any, _name, item: any) => [
                      `${money(value)} · ${item?.payload?.orders ?? 0} sales`,
                      item?.payload?.label ?? "",
                    ]}
                  />
                  <Area type="monotone" dataKey="revenue" stroke="#6d6cf6" strokeWidth={2.4} fill="url(#revenue-fill)" activeDot={{ r: 4 }} />
                </AreaChart>
              </ResponsiveContainer>
            )}
            {data && <span className="dp-chart-peak">Peak {money(chartMax)}</span>}
          </div>
        </section>

        <section className="dp-card dp-quick-card">
          <header className="dp-card-head">
            <div>
              <h2>Quick actions</h2>
              <p>The jobs you actually come here for</p>
            </div>
          </header>
          <div className="dp-quick-list">
            <button onClick={() => onNavigate("sales")}>
              <span className="dp-quick-icon"><Wrench size={18} /></span>
              <span><strong>Fix a mistaken payment</strong><small>Mark unpaid, correct an amount, or change cash → bank</small></span>
              <ArrowUpRight size={17} />
            </button>
            <button onClick={onOpenPalette}>
              <span className="dp-quick-icon"><Search size={18} /></span>
              <span><strong>Find any record</strong><small>Invoice, customer, product or staff member</small></span>
              <ArrowUpRight size={17} />
            </button>
            <button onClick={() => onNavigate("table", "Product")}>
              <span className="dp-quick-icon"><PackageX size={18} /></span>
              <span><strong>Review stock</strong><small>{data ? `${data.lowStock.length} low-stock item${data.lowStock.length === 1 ? "" : "s"} flagged` : "Check products and quantities"}</small></span>
              <ArrowUpRight size={17} />
            </button>
            <button onClick={() => onNavigate("corrections")}>
              <span className="dp-quick-icon"><History size={18} /></span>
              <span><strong>Correction history</strong><small>See who changed what, why, and when</small></span>
              <ArrowUpRight size={17} />
            </button>
          </div>
        </section>
      </div>

      <div className="dp-dashboard-grid dp-dashboard-grid-two">
        <section className="dp-card">
          <header className="dp-card-head">
            <div>
              <h2>Needs attention</h2>
              <p>Invoices where the customer still owes money</p>
            </div>
            <button className="dp-link" onClick={() => onNavigate("sales")}>View all <ChevronRight size={14} /></button>
          </header>
          <div className="dp-list">
            {!data ? <div className="dp-skeleton dp-skeleton-rows" /> : data.unpaidSales.length === 0 ? (
              <div className="dp-empty-small"><ShieldCheck size={20} /> Every invoice is fully settled.</div>
            ) : data.unpaidSales.map((sale) => (
              <div className="dp-list-row" key={sale.id}>
                <div className="dp-list-main">
                  <strong>{sale.customer?.name ?? "Walk-in customer"}</strong>
                  <span>{sale.invoiceNumber} · {relativeTime(sale.createdAt)}</span>
                </div>
                <div className="dp-list-amount dp-amount-due">{money(outstandingOf(sale))}</div>
                <button className="dp-btn dp-btn-sm" onClick={() => onFixPayment(sale.id)}>Fix</button>
              </div>
            ))}
          </div>
        </section>

        <section className="dp-card">
          <header className="dp-card-head">
            <div>
              <h2>Low stock</h2>
              <p>Products at or below their reorder threshold</p>
            </div>
            <button className="dp-link" onClick={() => onNavigate("table", "Product")}>Open products <ChevronRight size={14} /></button>
          </header>
          <div className="dp-list">
            {!data ? <div className="dp-skeleton dp-skeleton-rows" /> : data.lowStock.length === 0 ? (
              <div className="dp-empty-small"><PackageX size={20} /> Stock levels look healthy.</div>
            ) : data.lowStock.map((product) => (
              <div className="dp-list-row" key={product.id}>
                <div className="dp-list-main">
                  <strong>{product.name}</strong>
                  <span>{product.sku} · threshold {product.minimumStockThreshold}</span>
                </div>
                <div className="dp-list-amount dp-amount-low">{product.currentStock} <small>{product.unitType.toLowerCase()}</small></div>
                <button className="dp-icon-btn" aria-label={`Open ${product.name}`} onClick={() => onNavigate("table", "Product")}><ChevronRight size={16} /></button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="dp-card">
        <header className="dp-card-head">
          <div>
            <h2>Recent sales</h2>
            <p>The newest invoices across the shop</p>
          </div>
          <button className="dp-link" onClick={() => onNavigate("table", "Sale")}>Open sales table <ChevronRight size={14} /></button>
        </header>
        <div className="dp-table-wrap">
          <table className="dp-table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Paid</th>
                <th>Status</th>
                <th>Cashier</th>
                <th>When</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {!data ? (
                <tr><td colSpan={8}><div className="dp-skeleton dp-skeleton-rows" /></td></tr>
              ) : data.recentSales.map((sale) => (
                <tr key={sale.id} onClick={() => onOpenSale(sale.id)}>
                  <td><span className="dp-mono">{sale.invoiceNumber}</span></td>
                  <td>{sale.customer?.name ?? <span className="dp-muted">Walk-in</span>}</td>
                  <td>{money(sale.total)}</td>
                  <td>{money(sale.paidAmount)}</td>
                  <td>
                    <span className={`dp-badge dp-badge-${sale.balance < 0 ? "amber" : "green"}`}>
                      {sale.balance < 0 ? "Unpaid" : "Paid"}
                    </span>
                  </td>
                  <td>{sale.cashier?.name ?? "—"}</td>
                  <td className="dp-muted">{relativeTime(sale.createdAt)}</td>
                  <td><ChevronRight size={16} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="dp-dashboard-grid dp-dashboard-grid-two">
        <section className="dp-card">
          <header className="dp-card-head">
            <div>
              <h2>Latest corrections</h2>
              <p>Developer activity written to the audit log</p>
            </div>
            <button className="dp-link" onClick={() => onNavigate("corrections")}>History <ChevronRight size={14} /></button>
          </header>
          <div className="dp-timeline">
            {!data ? <div className="dp-skeleton dp-skeleton-rows" /> : data.recentCorrections.length === 0 ? (
              <div className="dp-empty-small"><History size={20} /> No developer corrections yet.</div>
            ) : data.recentCorrections.map((entry) => {
              const detail = (() => { try { return JSON.parse(entry.details ?? "{}"); } catch { return {}; } })();
              return (
                <div className="dp-timeline-row" key={entry.id}>
                  <span className={`dp-badge dp-badge-${statusTone(entry.action)}`}>{entry.action.replace(/_/g, " ").toLowerCase()}</span>
                  <div>
                    <strong>{detail.invoiceNumber ? `Invoice ${detail.invoiceNumber}` : `${detail.model ?? "Record"} corrected`}</strong>
                    <p>{detail.reason ?? "No reason recorded"}</p>
                  </div>
                  <time>{relativeTime(entry.createdAt)}</time>
                </div>
              );
            })}
          </div>
        </section>

        <section className="dp-card dp-database-card">
          <header className="dp-card-head">
            <div>
              <h2>Database at a glance</h2>
              <p>Every table in the shop database, ready to inspect</p>
            </div>
            <span className="dp-pill dp-pill-soft"><ReceiptText size={13} /> {models.length} tables</span>
          </header>
          <div className="dp-db-grid">
            {models.map((model) => (
              <button key={model.name} className="dp-db-chip" onClick={() => onNavigate("table", model.name)}>
                <span>{model.name.replace(/([a-z])([A-Z])/g, "$1 $2")}</span>
                <strong>{model.count.toLocaleString()}</strong>
              </button>
            ))}
          </div>
          <p className="dp-note"><ShieldCheck size={13} /> Read-only ledgers stay protected. Edits are validated and audited.</p>
        </section>
      </div>
    </div>
  );
}

export function LastCorrection({ createdAt }: { createdAt: string }) {
  return <span>{formatDateTime(createdAt)}</span>;
}
