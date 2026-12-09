export type Field = {
  name: string;
  type: string;
  required: boolean;
  editable: boolean;
  isId: boolean;
  autoLocked: boolean;
  options: string[] | null;
};

export type Model = {
  name: string;
  count: number;
  readOnly: boolean;
  readOnlyReason: string | null;
  fields: Field[];
};

export type Row = {
  record: Record<string, any>;
  revision: string;
  related: Record<string, string>;
};

export type Session = {
  username: string;
  name: string;
  expiresAt: string;
  sessionHours: number;
};

export type SalePayment = {
  id: string;
  amount: number;
  method: string;
  balanceAfter: number;
  createdAt: string;
  receivedBy: { id: string; name: string };
};

export type SaleSummary = {
  id: string;
  invoiceNumber: string;
  total: number;
  paidAmount: number;
  balance: number;
  paymentMethod: string;
  createdAt: string;
  customer: { id: string; name: string } | null;
  cashier: { id: string; name: string } | null;
};

export class PortalError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

const base = "/api/developer";

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "X-Developer-Portal": "1",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!response.ok) {
    if (response.status === 401 && path !== "/login" && typeof window !== "undefined") {
      window.dispatchEvent(new Event("dp:unauthorized"));
    }
    throw new PortalError(data?.error || "Something went wrong. Please try again.", response.status);
  }
  return data as T;
}

export async function downloadCsv(model: string, search: string) {
  const response = await fetch(`${base}/export/${model}?search=${encodeURIComponent(search)}`, {
    credentials: "same-origin",
    headers: { "X-Developer-Portal": "1" },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new PortalError(data?.error || "Export failed", response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `adzone-${model.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const moneyFormatter = new Intl.NumberFormat("en-LK", {
  style: "currency",
  currency: "LKR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactFormatter = new Intl.NumberFormat("en-LK", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export const money = (value: unknown) => {
  const number = Number(value);
  return moneyFormatter.format(Number.isFinite(number) ? number : 0);
};

export const compactMoney = (value: unknown) => {
  const number = Number(value);
  return `LKR ${compactFormatter.format(Number.isFinite(number) ? number : 0)}`;
};

export const number = (value: unknown) => new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(Number(value) || 0);

export const label = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());

export const relatedLabel: Record<string, string> = {
  customerId: "customerName",
  cashierId: "cashierName",
  supplierId: "supplierName",
  categoryId: "categoryName",
  materialId: "materialName",
  receivedById: "receivedByName",
  saleId: "saleInvoiceNumber",
  productId: "productName",
};

export function display(value: unknown, type?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (type === "DateTime" || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value))) {
    return formatDateTime(value);
  }
  return String(value);
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDate(value: unknown) {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

export function formatDateTime(value: unknown) {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
}

export function relativeTime(value: unknown) {
  if (!value) return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "—";
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatDate(value);
}

export const outstandingOf = (sale: { balance: number; total: number; paidAmount: number }) =>
  Math.max(0, Number((sale.total - sale.paidAmount).toFixed(2)));

export const overpaidOf = (sale: { balance: number; total: number; paidAmount: number }) =>
  Math.max(0, Number((sale.paidAmount - sale.total).toFixed(2)));

export function toInputDateTime(value: unknown) {
  if (!value) return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  const pad = (input: number) => String(input).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const statusTone = (value: unknown) => {
  const text = String(value ?? "").toUpperCase();
  if (["PAID", "ACTIVE", "RESOLVED", "CASH", "BANK", "STOCK_IN", "ADJUSTMENT_IN"].includes(text)) return "green";
  if (["UNPAID", "CREDIT", "UNREAD", "INACTIVE", "DAMAGED", "ADJUSTMENT_OUT"].includes(text)) return "amber";
  if (["CORRECTION", "WASTAGE", "RETURNED", "READ"].includes(text)) return "violet";
  return "slate";
};

export function parseDetails(details: unknown): Record<string, any> | null {
  if (typeof details !== "string" || !details) return null;
  try {
    return JSON.parse(details);
  } catch {
    return null;
  }
}
