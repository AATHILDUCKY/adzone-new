"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  Database,
  History,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  Table2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import "./portal.css";
import { api, label, type Model, type Session } from "./_lib";
import { Login } from "./_components/Login";
import { Dashboard } from "./_components/Dashboard";
import { Sales } from "./_components/Sales";
import { Corrections } from "./_components/Corrections";
import { Explorer } from "./_components/Explorer";
import { RecordDrawer } from "./_components/RecordDrawer";
import { PaymentModal } from "./_components/PaymentModal";
import { CommandPalette } from "./_components/CommandPalette";

type View = "dashboard" | "sales" | "corrections" | "table";

const tableGroups: Array<{ title: string; models: string[] }> = [
  { title: "Sales", models: ["Sale", "SaleItem", "SalePayment"] },
  { title: "Catalogue & stock", models: ["Product", "Category", "InventoryTransaction", "StockAlert", "BannerSizePreset", "Supplier", "SupplierSupplyItem", "SupplierSupplyRecord"] },
  { title: "People", models: ["Customer", "User", "NotificationRecipient"] },
  { title: "System", models: ["AuditLog", "AppMeta"] },
];

export default function DeveloperPortal() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [authMessage, setAuthMessage] = useState("");
  const [models, setModels] = useState<Model[]>([]);
  const [modelsError, setModelsError] = useState("");
  const [view, setView] = useState<View>("dashboard");
  const [modelName, setModelName] = useState("Sale");
  const [tableSearch, setTableSearch] = useState("");
  const [drawer, setDrawer] = useState<{ model: string; id: string } | null>(null);
  const [fixSaleId, setFixSaleId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    api<Session>("/session")
      .then((result) => active && setSession(result))
      .catch((error) => {
        if (!active) return;
        if (error.status === 503) setAuthMessage(error.message);
        else if (error.status !== 401) setAuthMessage("Could not reach the Adzone server. Check that it is running and try again.");
      })
      .finally(() => active && setBooting(false));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    let active = true;
    api<Model[]>("/models")
      .then((result) => active && setModels(result))
      .catch((error) => active && setModelsError(error.message));
    return () => {
      active = false;
    };
  }, [session]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (session) setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [session]);

  useEffect(() => {
    const handler = () => {
      setSession(null);
      setModels([]);
      setDrawer(null);
      setFixSaleId(null);
      setPaletteOpen(false);
      toast.error("Your developer session expired. Sign in again.");
    };
    window.addEventListener("dp:unauthorized", handler);
    return () => window.removeEventListener("dp:unauthorized", handler);
  }, []);

  useEffect(() => {
    document.body.style.overflow = drawer || fixSaleId || paletteOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawer, fixSaleId, paletteOpen]);

  const navigate = useCallback((next: "dashboard" | "sales" | "corrections" | "table", model?: string) => {
    setView(next);
    if (model) setModelName(model);
    if (next === "table") setTableSearch("");
    setSidebarOpen(false);
  }, []);

  const openTable = useCallback((model: string, search: string) => {
    setModelName(model);
    setTableSearch(search);
    setView("table");
    setSidebarOpen(false);
  }, []);

  const openRecord = useCallback((model: string, id: string) => {
    setDrawer({ model, id });
  }, []);

  const openSale = useCallback((id: string) => setDrawer({ model: "Sale", id }), []);

  const startFixPayment = useCallback((id: string) => {
    setDrawer(null);
    setFixSaleId(id);
  }, []);

  const model = useMemo(() => models.find((entry) => entry.name === modelName) ?? null, [models, modelName]);
  const drawerModel = useMemo(() => (drawer ? models.find((entry) => entry.name === drawer.model) ?? null : null), [drawer, models]);

  const logout = useCallback(async () => {
    try {
      await api("/logout", { method: "POST", body: "{}" });
    } catch {
      // The local session is cleared even if the server session already expired.
    }
    setSession(null);
    setModels([]);
    setDrawer(null);
    setFixSaleId(null);
    setPaletteOpen(false);
    toast.success("Signed out");
  }, []);

  const handleSaved = useCallback((message: string) => {
    setDrawer(null);
    setRefreshKey((value) => value + 1);
    toast.success(message);
  }, []);

  if (booting) {
    return (
      <main className="dp-splash">
        <div className="dp-brand-mark dp-brand-mark-lg"><Database size={26} /></div>
        <p className="dp-kicker">Adzone developer workspace</p>
        <h1>Opening a secure session</h1>
        <LoaderCircle size={22} className="dp-spin" />
      </main>
    );
  }

  if (!session) {
    return (
      <Login onAuthenticated={(result) => { setSession(result); setAuthMessage(""); }} disabledMessage={authMessage} />
    );
  }

  const currentLabel =
    view === "dashboard" ? "Overview"
      : view === "sales" ? "Payment fixes"
        : view === "corrections" ? "Corrections"
          : label(modelName);

  const grouped = tableGroups
    .map((group) => ({ ...group, entries: group.models.map((name) => models.find((entry) => entry.name === name)).filter(Boolean) as Model[] }))
    .filter((group) => group.entries.length > 0);
  const groupedNames = new Set(grouped.flatMap((group) => group.entries.map((entry) => entry.name)));
  const ungrouped = models.filter((entry) => !groupedNames.has(entry.name));
  if (ungrouped.length) grouped.push({ title: "Other", models: [], entries: ungrouped });

  return (
    <main className="dp-app">
      {sidebarOpen && <div className="dp-sidebar-scrim" onClick={() => setSidebarOpen(false)} />}

      <aside className={`dp-sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="dp-sidebar-top">
          <a className="dp-brand dp-brand-light" href="/developer-portal">
            <span className="dp-brand-mark"><Database size={19} /></span>
            <span className="dp-brand-copy">adzone<span>Developer workspace</span></span>
          </a>
          <button className="dp-icon-btn dp-sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close navigation"><X size={18} /></button>
        </div>

        <nav className="dp-sidebar-nav" aria-label="Developer portal">
          <p className="dp-nav-label">Workspace</p>
          <button className={`dp-nav-link ${view === "dashboard" ? "active" : ""}`} onClick={() => navigate("dashboard")}>
            <LayoutDashboard size={17} /> Overview
          </button>
          <button className={`dp-nav-link ${view === "sales" && !tableSearch ? "active" : ""}`} onClick={() => navigate("sales")}>
            <Wrench size={17} /> Fix a payment
            {models.length > 0 && <span className="dp-nav-badge live">{models.find((entry) => entry.name === "Sale")?.count.toLocaleString() ?? 0}</span>}
          </button>
          <button className={`dp-nav-link ${view === "corrections" ? "active" : ""}`} onClick={() => navigate("corrections")}>
            <History size={17} /> Corrections
          </button>

          <p className="dp-nav-label">Database <span>{models.reduce((sum, entry) => sum + entry.count, 0).toLocaleString()}</span></p>
          {grouped.map((group) => (
            <div className="dp-nav-group" key={group.title}>
              <p className="dp-nav-sublabel">{group.title}</p>
              {group.entries.map((entry) => (
                <button
                  key={entry.name}
                  className={`dp-nav-link dp-nav-table ${view === "table" && modelName === entry.name ? "active" : ""}`}
                  onClick={() => navigate("table", entry.name)}
                >
                  <Table2 size={15} /> {label(entry.name)}
                  <span className="dp-nav-badge">{entry.count.toLocaleString()}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="dp-sidebar-foot">
          <div className="dp-sidebar-user">
            <span className="dp-avatar">{session.name.charAt(0).toUpperCase()}</span>
            <div>
              <strong>{session.name}</strong>
              <small>Session until {new Date(session.expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</small>
            </div>
            <button className="dp-icon-btn" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={17} /></button>
          </div>
          <p className="dp-sidebar-note"><ShieldCheck size={12} /> Separate database · audited edits</p>
        </div>
      </aside>

      <div className="dp-main">
        <header className="dp-topbar">
          <div className="dp-topbar-left">
            <button className="dp-icon-btn dp-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open navigation"><Menu size={19} /></button>
            <nav className="dp-breadcrumb" aria-label="Breadcrumb">
              <button onClick={() => navigate("dashboard")}>Workspace</button>
              <ChevronRight size={13} />
              <strong>{currentLabel}</strong>
            </nav>
          </div>
          <div className="dp-topbar-right">
            <button className="dp-search-trigger" onClick={() => setPaletteOpen(true)}>
              <Search size={16} />
              <span>Search everything</span>
              <kbd>⌘K</kbd>
            </button>
            <span className="dp-topbar-divider" />
            <span className="dp-topbar-user">
              <span className="dp-avatar dp-avatar-sm">{session.name.charAt(0).toUpperCase()}</span>
              <span>{session.name}<small>Developer</small></span>
            </span>
          </div>
        </header>

        <div className="dp-content">
          {modelsError && <div className="dp-alert dp-alert-error">Could not load the database schema: {modelsError}</div>}

          {view === "dashboard" && (
            <Dashboard
              session={session}
              models={models}
              onNavigate={navigate}
              onOpenSale={openSale}
              onFixPayment={startFixPayment}
              onOpenPalette={() => setPaletteOpen(true)}
            />
          )}

          {view === "sales" && (
            <Sales
              refreshKey={refreshKey}
              onOpenSale={openSale}
              onFixPayment={startFixPayment}
            />
          )}

          {view === "corrections" && <Corrections refreshKey={refreshKey} models={models} />}

          {view === "table" && model && (
            <Explorer
              key={`${model.name}:${tableSearch}`}
              model={model}
              refreshKey={refreshKey}
              initialSearch={tableSearch}
              onOpenRecord={(id) => openRecord(model.name, id)}
            />
          )}

          {view === "table" && !model && (
            <div className="dp-loading"><LoaderCircle size={20} className="dp-spin" /> Loading table…</div>
          )}
        </div>
      </div>

      {drawer && drawerModel && (
        <RecordDrawer
          model={drawerModel}
          recordId={drawer.id}
          onClose={() => setDrawer(null)}
          onSaved={handleSaved}
          onFixPayment={startFixPayment}
        />
      )}

      {fixSaleId && (
        <PaymentModal
          saleId={fixSaleId}
          onClose={() => setFixSaleId(null)}
          onSaved={(message) => {
            setFixSaleId(null);
            setRefreshKey((value) => value + 1);
            toast.success(message);
          }}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        models={models}
        onClose={() => setPaletteOpen(false)}
        onOpenSale={(id) => { setPaletteOpen(false); openSale(id); }}
        onOpenTable={(table, search) => { setPaletteOpen(false); openTable(table, search); }}
      />
    </main>
  );
}
