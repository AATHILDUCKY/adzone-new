"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Banknote, Check, Landmark, LoaderCircle, X } from "lucide-react";
import { api, money, type Row, type SalePayment } from "../_lib";

type SaleDetail = Row & {
  context: {
    sale: {
      id: string;
      invoiceNumber: string;
      total: number;
      paidAmount: number;
      balance: number;
      paymentMethod: string;
      createdAt: string;
      customer: { name: string } | null;
      cashier: { name: string } | null;
      payments: SalePayment[];
    } | null;
  };
};

type Props = {
  saleId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
};

export function PaymentModal({ saleId, onClose, onSaved }: Props) {
  const [detail, setDetail] = useState<SaleDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [method, setMethod] = useState<"CASH" | "BANK">("CASH");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<SaleDetail>(`/records/Sale/${encodeURIComponent(saleId)}`)
      .then((result) => {
        if (!active) return;
        setDetail(result);
        const sale = result.context?.sale;
        if (sale) {
          setPaidAmount(String(sale.paidAmount ?? 0));
          setMethod(sale.paymentMethod === "BANK" ? "BANK" : "CASH");
        }
      })
      .catch((loadFailure) => active && setLoadError(loadFailure.message));
    return () => {
      active = false;
    };
  }, [saleId]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [busy, onClose]);

  const sale = detail?.context?.sale;
  const recorded = useMemo(() => (sale?.payments ?? []).reduce((sum, payment) => sum + Number(payment.amount), 0), [sale]);
  const parsedPaid = paidAmount === "" ? NaN : Number(paidAmount);
  const validPaid = Number.isFinite(parsedPaid) && parsedPaid >= 0;
  const balance = sale && validPaid ? Number((parsedPaid - sale.total).toFixed(2)) : 0;
  const adjustment = validPaid ? Number((parsedPaid - recorded).toFixed(2)) : 0;
  const outstanding = sale && validPaid ? Math.max(0, Number((sale.total - parsedPaid).toFixed(2))) : 0;
  const overpaid = sale && validPaid ? Math.max(0, Number((parsedPaid - sale.total).toFixed(2))) : 0;

  async function apply() {
    if (!detail?.context?.sale || !validPaid || reason.trim().length < 8) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ adjustment: number }>(`/sales/${encodeURIComponent(saleId)}/payment`, {
        method: "POST",
        body: JSON.stringify({ paidAmount: parsedPaid, method, reason, revision: detail.revision }),
      });
      onSaved(
        result.adjustment === 0
          ? "Payment figure saved. The recorded amount already matched."
          : `Payment corrected. A ${money(Math.abs(result.adjustment))} ${result.adjustment > 0 ? "receipt" : "reversal"} was added to the ledger.`,
      );
    } catch (submitError: any) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dp-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section className="dp-modal" role="dialog" aria-modal="true" aria-labelledby="dp-payment-title">
        <header className="dp-modal-head">
          <div>
            <p className="dp-kicker dp-kicker-dark">Payment correction</p>
            <h2 id="dp-payment-title">{sale ? `Invoice ${sale.invoiceNumber}` : "Loading invoice…"}</h2>
            <p>{sale ? `${sale.customer?.name ?? "Walk-in customer"} · cashier ${sale.cashier?.name ?? "—"}` : "Fetching the current receipt…"}</p>
          </div>
          <button className="dp-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={20} /></button>
        </header>

        <div className="dp-modal-body">
          {loadError && <div className="dp-alert dp-alert-error">{loadError}</div>}
          {!sale && !loadError && <div className="dp-skeleton dp-skeleton-rows" />}
          {sale && (
            <>
              <div className="dp-summary-strip">
                <div><span>Invoice total</span><strong>{money(sale.total)}</strong></div>
                <div><span>Recorded paid</span><strong>{money(sale.paidAmount)}</strong></div>
                <div><span>Ledger receipts</span><strong>{money(recorded)}</strong></div>
                <div className={sale.balance < 0 ? "dp-text-amber" : "dp-text-green"}>
                  <span>{sale.balance < 0 ? "Outstanding" : "Settled"}</span>
                  <strong>{money(Math.abs(sale.balance))}</strong>
                </div>
              </div>

              <div className="dp-quick-fill">
                <button type="button" onClick={() => setPaidAmount(String(sale.total))}>Paid in full ({money(sale.total)})</button>
                <button type="button" onClick={() => setPaidAmount("0")}>Nothing paid</button>
                <button type="button" onClick={() => setPaidAmount(String(sale.paidAmount))}>Reset to current</button>
              </div>

              <label className="dp-label">
                Total amount actually received for this invoice
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={paidAmount}
                  onChange={(event) => setPaidAmount(event.target.value)}
                  autoFocus
                />
                <small>This is the cumulative amount received, not an extra payment.</small>
              </label>

              <div className="dp-field">
                <span className="dp-field-label">How did the customer pay?</span>
                <div className="dp-segmented">
                  <button type="button" className={method === "CASH" ? "active" : ""} onClick={() => setMethod("CASH")}>
                    <Banknote size={16} /> Cash
                  </button>
                  <button type="button" className={method === "BANK" ? "active" : ""} onClick={() => setMethod("BANK")}>
                    <Landmark size={16} /> Bank transfer
                  </button>
                </div>
              </div>

              <div className={`dp-preview ${outstanding > 0 ? "dp-preview-warn" : ""}`}>
                <div>
                  <span>Resulting status</span>
                  <strong>{outstanding > 0 ? `${money(outstanding)} still outstanding` : overpaid > 0 ? `${money(overpaid)} overpaid` : "Fully paid"}</strong>
                </div>
                <div>
                  <span>Ledger adjustment</span>
                  <strong>{adjustment === 0 ? "No change" : `${adjustment > 0 ? "+" : "−"}${money(Math.abs(adjustment))}`}</strong>
                </div>
              </div>
              {outstanding > 0 && (
                <p className="dp-hint"><AlertTriangle size={14} /> The sale will be marked CREDIT and the balance will show on the customer's account.</p>
              )}
              {overpaid > 0 && (
                <p className="dp-hint"><AlertTriangle size={14} /> The received amount is higher than the invoice total. Double-check before saving.</p>
              )}

              <label className="dp-label">
                Why are you correcting this payment?
                <textarea
                  rows={3}
                  maxLength={1000}
                  placeholder="Example: customer paid cash but the cashier tapped Card; the customer has now settled the full amount."
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
                <small>{reason.trim().length}/8 characters minimum · saved in the audit history</small>
              </label>

              {error && <div className="dp-alert dp-alert-error">{error}</div>}
            </>
          )}
        </div>

        <footer className="dp-modal-foot">
          <button className="dp-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="dp-btn dp-btn-primary"
            onClick={apply}
            disabled={busy || !sale || !validPaid || reason.trim().length < 8 || adjustment === 0 && balance === sale?.balance}
          >
            {busy ? <LoaderCircle size={16} className="dp-spin" /> : <Check size={16} />}
            {busy ? "Saving…" : "Apply correction"}
          </button>
        </footer>
      </section>
    </div>
  );
}
