import { Router, type RequestHandler } from "express";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError, asString } from "./validation";

/**
 * Developer portal
 * ----------------
 * A deliberately separate door into the business data for the shop owner.
 *
 * - Credentials live in a *separate* PostgreSQL database configured with
 *   DEVELOPER_DATABASE_URL / DEVELOPER_USERNAME / DEVELOPER_PASSWORD.
 * - Sessions are random bearer tokens stored hashed in that database, sent
 *   in an httpOnly, same-site cookie scoped to /api/developer.
 * - Every write is validated against Prisma's schema metadata (never raw SQL
 *   from a request), wrapped in a serializable transaction, and recorded in
 *   the main AuditLog with the reason supplied by the developer.
 * - POS ledger rows (payments, inventory movements) stay immutable; sale
 *   totals, stock and receipt adjustments are reconciled in the same
 *   transaction so the normal POS screens stay consistent.
 */

const PORTAL_MODULE = "developer-portal";
const cookieName = "adzone_developer_session";
const SESSION_MAX_AGE_HOURS = 72;
const MAX_LOGIN_ATTEMPTS = 8;
const LOGIN_WINDOW_MINUTES = 15;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const wrap = (handler: RequestHandler): RequestHandler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const models = Prisma.dmmf.datamodel.models;
const readOnlyModels = new Set(["AuditLog", "AppMeta", "SalePayment", "InventoryTransaction", "SupplierSupplyRecord"]);
const hiddenFields = new Set(["passwordHash"]);
const lockedFields: Record<string, string[]> = {
  // Derived money is recalculated from line items; never accept it directly.
  Sale: ["subtotal", "total", "balance"],
  SaleItem: ["saleId", "productId", "total"],
  StockAlert: ["productId", "currentStock", "thresholdValue", "resolvedAt"],
  User: ["id"],
};
const readOnlyReason: Record<string, string> = {
  AuditLog: "Audit history is append-only. Nothing here can be edited.",
  AppMeta: "Internal bookkeeping keys are managed by the application.",
  SalePayment: "Payments are an append-only ledger. Use “Fix a payment” to reconcile a mistaken receipt.",
  InventoryTransaction: "Stock movements are an append-only ledger. Change a product's stock to record a correction.",
  SupplierSupplyRecord: "Delivery history already changed stock. Correct the product's stock instead so the movement stays traceable.",
};

type AnyRecord = Record<string, any>;
let developerDb: PrismaClient | undefined;
export async function disconnectDeveloperDatabase() {
  await developerDb?.$disconnect();
}

function publicRecord(row: AnyRecord) {
  const clean: AnyRecord = {};
  for (const [key, value] of Object.entries(row ?? {})) {
    if (hiddenFields.has(key) || value instanceof Prisma.Decimal) continue;
    clean[key] = value;
  }
  return clean;
}
const revision = (row: AnyRecord) => sha256(JSON.stringify(publicRecord(row)));
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const round4 = (value: number) => Math.round((value + Number.EPSILON) * 10000) / 10000;

function fieldIsEditable(model: typeof models[number], field: typeof models[number]["fields"][number]) {
  if (readOnlyModels.has(model.name)) return false;
  if (field.kind !== "scalar") return false;
  if (hiddenFields.has(field.name)) return false;
  if (field.isId) return false;
  if (["createdAt", "updatedAt"].includes(field.name)) return false;
  if ((lockedFields[model.name] ?? []).includes(field.name)) return false;
  return true;
}

function autoLocked(model: typeof models[number], field: typeof models[number]["fields"][number]) {
  if (fieldIsEditable(model, field)) return false;
  return !hiddenFields.has(field.name);
}

const fieldOptions: Record<string, Record<string, string[]>> = {
  User: {
    role: ["ADMIN", "CASHIER", "INVENTORY_MANAGER", "AUDITOR"],
    status: ["ACTIVE", "INACTIVE"],
  },
  Product: {
    status: ["ACTIVE", "INACTIVE"],
    unitType: ["PIECE", "SQFT", "FEET", "ROLL"],
  },
  Sale: {
    paymentMethod: ["CASH", "BANK", "CREDIT"],
  },
  StockAlert: {
    status: ["UNREAD", "READ", "RESOLVED"],
  },
  InventoryTransaction: {
    transactionType: ["STOCK_IN", "SALE_OUT", "ADJUSTMENT_IN", "ADJUSTMENT_OUT", "WASTAGE", "DAMAGED", "RETURNED"],
  },
};

// Human-friendly labels for foreign keys shown in the explorer tables.
const relationConfig: Record<string, Record<string, string[]>> = {
  Sale: { customer: ["name"], cashier: ["name"] },
  Product: { category: ["name"], supplier: ["name"], material: ["name"] },
  SaleItem: { sale: ["invoiceNumber"], product: ["name"] },
  InventoryTransaction: { product: ["name"] },
  SalePayment: { sale: ["invoiceNumber"], receivedBy: ["name"] },
  StockAlert: { product: ["name"] },
  SupplierSupplyItem: { supplier: ["name"] },
  SupplierSupplyRecord: { supplier: ["name"] },
};
const relationLabelKeys: Record<string, string> = {
  customer: "customerName",
  cashier: "cashierName",
  category: "categoryName",
  supplier: "supplierName",
  material: "materialName",
  sale: "saleInvoiceNumber",
  product: "productName",
  receivedBy: "receivedByName",
};

function relationInclude(modelName: string) {
  const config = relationConfig[modelName];
  if (!config) return undefined;
  return Object.fromEntries(
    Object.entries(config).map(([relation, fields]) => [
      relation,
      { select: Object.fromEntries(fields.map((field) => [field, true])) },
    ]),
  ) as AnyRecord | undefined;
}

function attachRelations(modelName: string, rows: AnyRecord[]) {
  const config = relationConfig[modelName];
  if (!config) return rows.map((record) => ({ record: publicRecord(record), revision: revision(record), related: {} }));
  return rows.map((row) => {
    const related: AnyRecord = {};
    for (const [relation, fields] of Object.entries(config)) {
      const value = row[relation];
      if (value && typeof value === "object") {
        related[relationLabelKeys[relation] ?? `${relation}Label`] = fields.map((f) => value[f]).filter(Boolean).join(" · ");
      }
    }
    return { record: publicRecord(row), revision: revision(row), related };
  });
}

const delegate = (client: any, model: string): any => client[model[0].toLowerCase() + model.slice(1)];
const idFieldFor = (model: typeof models[number]) => model.fields.find((f) => f.isId)!.name;
const sortFieldFor = (model: typeof models[number], requested?: unknown) => {
  const name = typeof requested === "string" ? requested : "";
  if (name && model.fields.some((field) => field.name === name && field.kind === "scalar")) return name;
  return model.fields.some((field) => field.name === "createdAt") ? "createdAt" : idFieldFor(model);
};

function parseDate(value: string) {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new ApiError(400, "Enter a valid date and time");
  return parsed;
}

function validateValue(modelName: string, fieldName: string, field: typeof models[number]["fields"][number], value: unknown) {
  if (field.name === "id" || field.isId) throw new ApiError(400, "Record IDs cannot be edited");
  if (value === null) {
    if (field.isRequired) throw new ApiError(400, `${fieldName} is required`);
    return null;
  }
  const options = fieldOptions[modelName]?.[field.name];
  if (field.type === "String") {
    if (typeof value !== "string") throw new ApiError(400, `${fieldName} must be text`);
    const text = value.trim();
    if (field.isRequired && !text) throw new ApiError(400, `${fieldName} is required`);
    if (text.length > 5000) throw new ApiError(400, `${fieldName} is too long (maximum 5,000 characters)`);
    if (options && !options.includes(text)) throw new ApiError(400, `${fieldName} must be one of ${options.join(", ")}`);
    if (/email/i.test(field.name) && text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
      throw new ApiError(400, `${fieldName} must be a valid email address`);
    }
    return text === "" ? null : text;
  }
  if (field.type === "Int") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new ApiError(400, `${fieldName} must be a whole number`);
    if (value < 0) throw new ApiError(400, `${fieldName} cannot be negative`);
    return value;
  }
  if (field.type === "Float") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new ApiError(400, `${fieldName} must be a number`);
    if (value < 0) throw new ApiError(400, `${fieldName} cannot be negative`);
    return /quantity|width|height|stock|rollLength|threshold|unitCost/i.test(field.name) ? round4(value) : money(value);
  }
  if (field.type === "Boolean") {
    if (typeof value !== "boolean") throw new ApiError(400, `${fieldName} must be true or false`);
    return value;
  }
  if (field.type === "DateTime") {
    if (typeof value !== "string") throw new ApiError(400, `${fieldName} must be a date`);
    return parseDate(value);
  }
  throw new ApiError(400, `${fieldName} cannot be edited`);
}

type PortalConfig =
  | { enabled: false; reason: string }
  | {
      enabled: true;
      url: string;
      username: string;
      password: string;
      name: string;
      sessionHours: number;
    };

function readConfig(): PortalConfig {
  const url = process.env.DEVELOPER_DATABASE_URL?.trim();
  const username = process.env.DEVELOPER_USERNAME?.trim();
  const password = process.env.DEVELOPER_PASSWORD;
  const name = process.env.DEVELOPER_NAME?.trim() || "Developer";
  const rawHours = Number(process.env.DEVELOPER_SESSION_HOURS ?? 8);
  const sessionHours = Number.isFinite(rawHours) ? Math.min(SESSION_MAX_AGE_HOURS, Math.max(1, Math.round(rawHours))) : 8;

  if (!url && !username && !password) {
    return { enabled: false, reason: "Developer portal is not configured on this server." };
  }
  if (!url || !username || !password) {
    return {
      enabled: false,
      reason: "Developer portal is partially configured. Set DEVELOPER_DATABASE_URL, DEVELOPER_USERNAME and DEVELOPER_PASSWORD.",
    };
  }
  if (password.length < 16) {
    return { enabled: false, reason: "DEVELOPER_PASSWORD must be at least 16 characters. The portal stays locked until it is." };
  }

  try {
    const target = new URL(url);
    const main = new URL(process.env.DATABASE_URL ?? "");
    const sameHost = target.hostname === main.hostname && (target.port || "5432") === (main.port || "5432");
    if (sameHost && target.pathname === main.pathname) {
      const targetSchema = target.searchParams.get("schema") || "public";
      const mainSchema = main.searchParams.get("schema") || "public";
      if (targetSchema === mainSchema) {
        return {
          enabled: false,
          reason:
            "Developer authentication must use a separate PostgreSQL database or schema from the main application. Add ?schema=developer to DEVELOPER_DATABASE_URL or point it at a dedicated database.",
        };
      }
      // A dedicated database is stronger, but a separate schema is still an
      // isolated set of tables when the host cannot create databases.
      console.warn(
        `[developer-portal] using schema "${targetSchema}" in the main database. A dedicated developer database is recommended.`,
      );
    }
  } catch {
    return { enabled: false, reason: "DEVELOPER_DATABASE_URL is not a valid PostgreSQL connection URL." };
  }

  return { enabled: true, url, username, password, name, sessionHours };
}

function buildSalesWhere(search: string) {
  if (!search) return {};
  return {
    OR: [
      { invoiceNumber: { contains: search, mode: Prisma.QueryMode.insensitive } },
      { paymentMethod: { contains: search, mode: Prisma.QueryMode.insensitive } },
      { customer: { name: { contains: search, mode: Prisma.QueryMode.insensitive } } },
      { cashier: { name: { contains: search, mode: Prisma.QueryMode.insensitive } } },
    ],
  } satisfies Prisma.SaleWhereInput;
}

const saleListSelect = {
  id: true,
  invoiceNumber: true,
  total: true,
  paidAmount: true,
  balance: true,
  paymentMethod: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  cashier: { select: { id: true, name: true } },
} satisfies Prisma.SaleSelect;

function csvEscape(value: unknown) {
  if (value === null || value === undefined) return "";
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function createDeveloperRouter() {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });

  const portal = readConfig();
  if (!portal.enabled) {
    console.warn(`[developer-portal] disabled: ${portal.reason}`);
    router.use((_req, res) => {
      res.status(503).json({ error: portal.reason, disabled: true });
    });
    return router;
  }

  const { url, username, password, name, sessionHours = 8 } = portal;
  let db: PrismaClient;
  try {
    db = developerDb = new PrismaClient({ datasources: { db: { url } } });
    await db.$connect();

    // Prisma points search_path at ?schema=<name>, but PostgreSQL does not
    // create that schema automatically. Without this, a fresh database or a
    // newly pulled server fails with `3F000: no schema has been selected to
    // create in`. Creating the schema is additive only: existing tables and
    // rows are left untouched.
    const targetSchema = new URL(url).searchParams.get("schema")?.trim();
    if (targetSchema && targetSchema !== "public") {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(targetSchema)) {
        throw new Error(
          `Invalid schema name "${targetSchema}" in DEVELOPER_DATABASE_URL. Use only letters, digits and underscores.`,
        );
      }
      await db.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${targetSchema}"`);
    }

    await db.$executeRaw`
      CREATE TABLE IF NOT EXISTS "DeveloperAccount" (
        "username" TEXT PRIMARY KEY,
        "name" TEXT NOT NULL,
        "passwordHash" TEXT NOT NULL,
        "lastLoginAt" TIMESTAMPTZ
      )
    `;
    await db.$executeRaw`ALTER TABLE "DeveloperAccount" ADD COLUMN IF NOT EXISTS "lastLoginAt" TIMESTAMPTZ`;
    await db.$executeRaw`
      CREATE TABLE IF NOT EXISTS "DeveloperSession" (
        "tokenHash" TEXT PRIMARY KEY,
        "username" TEXT NOT NULL,
        "credentialVersion" TEXT NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "expiresAt" TIMESTAMPTZ NOT NULL
      )
    `;
    await db.$executeRaw`
      CREATE TABLE IF NOT EXISTS "DeveloperLoginAttempt" (
        "key" TEXT PRIMARY KEY,
        "attempts" INTEGER NOT NULL,
        "expiresAt" TIMESTAMPTZ NOT NULL
      )
    `;
  } catch (error) {
    console.error("[developer-portal] Could not open the developer database.", error);
    router.use((_req, res) => {
      res.status(503).json({ error: "The developer database is unreachable. Check DEVELOPER_DATABASE_URL.", disabled: true });
    });
    return router;
  }

  const credentialVersion = sha256(`${username}:${password}`);
  let passwordHash: string;
  try {
    const accounts = await db.$queryRaw<{ passwordHash: string }[]>`
      SELECT "passwordHash" FROM "DeveloperAccount" WHERE "username" = ${username}
    `;
    const passwordMatchesStored = accounts[0] ? await bcrypt.compare(password, accounts[0].passwordHash) : false;
    passwordHash = passwordMatchesStored ? accounts[0].passwordHash : await bcrypt.hash(password, 12);
    await db.$executeRaw`
      INSERT INTO "DeveloperAccount" ("username", "name", "passwordHash")
      VALUES (${username}, ${name}, ${passwordHash})
      ON CONFLICT ("username") DO UPDATE SET "name" = EXCLUDED."name", "passwordHash" = EXCLUDED."passwordHash"
    `;
    await db.$executeRaw`
      DELETE FROM "DeveloperSession" WHERE "expiresAt" < NOW() OR "credentialVersion" <> ${credentialVersion}
    `;
    await db.$executeRaw`DELETE FROM "DeveloperLoginAttempt" WHERE "expiresAt" < NOW()`;
  } catch (error) {
    console.error("[developer-portal] Could not prepare developer credentials.", error);
    router.use((_req, res) => {
      res.status(503).json({ error: "The developer database is not ready. Check DEVELOPER_DATABASE_URL and its permissions.", disabled: true });
    });
    return router;
  }

  // Secure by default in production. DEVELOPER_COOKIE_SECURE=false is an
  // explicit escape hatch for servers that only expose plain HTTP.
  const secureCookie =
    process.env.DEVELOPER_COOKIE_SECURE === "false"
      ? false
      : process.env.DEVELOPER_COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  const cookieOptions = {
    httpOnly: true,
    secure: secureCookie,
    sameSite: "strict" as const,
    path: "/api/developer",
  };

  // CSRF defence: non-GET requests need the custom portal header and JSON.
  router.use((req, _res, next) => {
    if (!["GET", "HEAD"].includes(req.method) && (req.get("X-Developer-Portal") !== "1" || !req.is("application/json"))) {
      return next(new ApiError(403, "Invalid portal request"));
    }
    if (req.get("Sec-Fetch-Site") === "cross-site") return next(new ApiError(403, "Cross-site access is forbidden"));
    next();
  });

  router.post(
    "/login",
    wrap(async (req, res) => {
      const suppliedUsername = typeof req.body?.username === "string" ? req.body.username.trim() : "";
      const suppliedPassword = typeof req.body?.password === "string" ? req.body.password : "";
      const key = sha256(`${req.ip ?? "unknown"}|${suppliedUsername.toLowerCase()}`);

      const attempts = await db.$queryRaw<{ attempts: number }[]>`
        SELECT "attempts" FROM "DeveloperLoginAttempt" WHERE "key" = ${key} AND "expiresAt" > NOW()
      `;
      if ((attempts[0]?.attempts ?? 0) >= MAX_LOGIN_ATTEMPTS) {
        throw new ApiError(429, `Too many login attempts. Try again in ${LOGIN_WINDOW_MINUTES} minutes.`);
      }

      const validPassword =
        suppliedPassword.length > 0 &&
        suppliedPassword.length <= 200 &&
        (await bcrypt.compare(suppliedPassword, passwordHash));
      const validUsername = suppliedUsername === username;

      if (!validUsername || !validPassword) {
        await db.$executeRaw`
          INSERT INTO "DeveloperLoginAttempt" ("key", "attempts", "expiresAt")
          VALUES (${key}, 1, NOW() + INTERVAL '15 minutes')
          ON CONFLICT ("key") DO UPDATE SET
            "attempts" = CASE WHEN "DeveloperLoginAttempt"."expiresAt" > NOW() THEN "DeveloperLoginAttempt"."attempts" + 1 ELSE 1 END,
            "expiresAt" = NOW() + INTERVAL '15 minutes'
        `;
        throw new ApiError(401, "Invalid username or password");
      }

      await db.$executeRaw`DELETE FROM "DeveloperLoginAttempt" WHERE "key" = ${key}`;

      const token = randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + sessionHours * 60 * 60 * 1000);
      await db.$executeRaw`
        INSERT INTO "DeveloperSession" ("tokenHash", "username", "credentialVersion", "expiresAt")
        VALUES (${sha256(token)}, ${username}, ${credentialVersion}, ${expiresAt})
      `;
      await db.$executeRaw`UPDATE "DeveloperAccount" SET "lastLoginAt" = NOW() WHERE "username" = ${username}`;
      res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionHours * 60 * 60 * 1000 });
      res.json({ username, name, expiresAt });
    }),
  );

  router.use(
    wrap(async (req, res, next) => {
      const token =
        req.headers.cookie
          ?.split(";")
          .map((value) => value.trim())
          .find((value) => value.startsWith(`${cookieName}=`))
          ?.slice(cookieName.length + 1) ?? "";
      if (!token) throw new ApiError(401, "Developer login required");
      const sessions = await db.$queryRaw<{ expiresAt: Date }[]>`
        SELECT "expiresAt" FROM "DeveloperSession"
        WHERE "tokenHash" = ${sha256(token)}
          AND "expiresAt" > NOW()
          AND "credentialVersion" = ${credentialVersion}
          AND "username" = ${username}
      `;
      if (!sessions.length) throw new ApiError(401, "Developer login required");
      res.locals.tokenHash = sha256(token);
      res.locals.expiresAt = sessions[0].expiresAt;
      next();
    }),
  );

  router.get("/session", (_req, res) => {
    res.json({ username, name, expiresAt: res.locals.expiresAt, sessionHours });
  });

  router.post(
    "/logout",
    wrap(async (_req, res) => {
      await db.$executeRaw`DELETE FROM "DeveloperSession" WHERE "tokenHash" = ${res.locals.tokenHash}`;
      res.clearCookie(cookieName, cookieOptions);
      res.json({ ok: true });
    }),
  );

  router.get(
    "/dashboard",
    wrap(async (_req, res) => {
      const now = new Date();
      const startOfToday = new Date(now);
      startOfToday.setHours(0, 0, 0, 0);
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      const trendStart = new Date(startOfToday);
      trendStart.setDate(trendStart.getDate() - 13);

      const [
        salesToday,
        revenueToday,
        receiptsToday,
        outstanding,
        salesThisMonth,
        customers,
        products,
        corrections,
        recentSales,
        unpaidSales,
        recentCorrections,
        trendRows,
        lowStockRows,
      ] = await Promise.all([
        prisma.sale.count({ where: { createdAt: { gte: startOfToday } } }),
        prisma.sale.aggregate({ where: { createdAt: { gte: startOfToday } }, _sum: { total: true, paidAmount: true } }),
        prisma.salePayment.aggregate({ where: { createdAt: { gte: startOfToday } }, _sum: { amount: true } }),
        prisma.sale.aggregate({ where: { balance: { lt: 0 } }, _sum: { balance: true }, _count: { _all: true } }),
        prisma.sale.aggregate({ where: { createdAt: { gte: startOfMonth } }, _sum: { total: true }, _count: { _all: true } }),
        prisma.customer.count(),
        prisma.product.count({ where: { status: "ACTIVE" } }),
        prisma.auditLog.count({ where: { module: PORTAL_MODULE } }),
        prisma.sale.findMany({ orderBy: { createdAt: "desc" }, take: 6, select: saleListSelect }),
        prisma.sale.findMany({ where: { balance: { lt: 0 } }, orderBy: { createdAt: "desc" }, take: 6, select: saleListSelect }),
        prisma.auditLog.findMany({
          where: { module: PORTAL_MODULE },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { id: true, action: true, details: true, createdAt: true },
        }),
        prisma.$queryRaw<Array<{ day: Date; revenue: number; orders: bigint }>>`
          SELECT DATE_TRUNC('day', "createdAt") AS "day", SUM("total")::float AS "revenue", COUNT(*)::bigint AS "orders"
          FROM "Sale"
          WHERE "createdAt" >= ${trendStart}
          GROUP BY 1
          ORDER BY 1 ASC
        `,
        prisma.$queryRaw<Array<{ id: string; name: string; sku: string; currentStock: number; minimumStockThreshold: number; unitType: string }>>`
          SELECT "id", "name", "sku", "currentStock", "minimumStockThreshold", "unitType"
          FROM "Product"
          WHERE "status" = 'ACTIVE' AND "currentStock" <= "minimumStockThreshold"
          ORDER BY ("minimumStockThreshold" - "currentStock") DESC
          LIMIT 5
        `,
      ]);

      const trendMap = new Map(
        trendRows.map((row) => [new Date(row.day).toISOString().slice(0, 10), { revenue: Number(row.revenue), orders: Number(row.orders) }]),
      );
      const revenueTrend = Array.from({ length: 14 }, (_, index) => {
        const day = new Date(trendStart);
        day.setDate(day.getDate() + index);
        const key = day.toISOString().slice(0, 10);
        const entry = trendMap.get(key);
        return {
          date: key,
          label: day.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
          revenue: money(entry?.revenue ?? 0),
          orders: entry?.orders ?? 0,
        };
      });

      res.json({
        stats: {
          salesToday,
          revenueToday: money(revenueToday._sum.total ?? 0),
          collectedToday: money(receiptsToday._sum.amount ?? 0),
          outstandingAmount: money(Math.abs(outstanding._sum.balance ?? 0)),
          outstandingCount: outstanding._count._all,
          salesThisMonth: salesThisMonth._count._all,
          revenueThisMonth: money(salesThisMonth._sum.total ?? 0),
          customers,
          products,
          corrections,
        },
        revenueTrend,
        recentSales,
        unpaidSales,
        recentCorrections,
        lowStock: lowStockRows.map((row) => ({ ...row, currentStock: Number(row.currentStock), minimumStockThreshold: Number(row.minimumStockThreshold) })),
      });
    }),
  );

  router.get(
    "/options",
    wrap(async (_req, res) => {
      const [customers, users, products, suppliers, categories, sales] = await Promise.all([
        prisma.customer.findMany({ orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true, phone: true } }),
        prisma.user.findMany({ orderBy: { name: "asc" }, take: 500, select: { id: true, name: true, role: true, status: true } }),
        prisma.product.findMany({ orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true, sku: true, unitType: true } }),
        prisma.supplier.findMany({ orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
        prisma.category.findMany({ orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }),
        prisma.sale.findMany({ orderBy: { createdAt: "desc" }, take: 300, select: { id: true, invoiceNumber: true } }),
      ]);
      res.json({ customers, users, products, suppliers, categories, sales });
    }),
  );

  router.get(
    "/models",
    wrap(async (_req, res) => {
      const counts = await Promise.all(
        models.map(async (model) => {
          try {
            return [model.name, await delegate(prisma, model.name).count()] as const;
          } catch {
            return [model.name, 0] as const;
          }
        }),
      );
      const countMap = new Map(counts);
      res.json(
        models.map((model) => ({
          name: model.name,
          count: countMap.get(model.name) ?? 0,
          readOnly: readOnlyModels.has(model.name),
          readOnlyReason: readOnlyReason[model.name] ?? null,
          fields: model.fields
            .filter((field) => field.kind === "scalar" && !hiddenFields.has(field.name))
            .map((field) => ({
              name: field.name,
              type: field.type,
              required: field.isRequired,
              editable: fieldIsEditable(model, field),
              isId: field.isId,
              autoLocked: autoLocked(model, field),
              options: fieldOptions[model.name]?.[field.name] ?? null,
            })),
        })),
      );
    }),
  );

  router.get(
    "/records/:model",
    wrap(async (req, res) => {
      const model = models.find((candidate) => candidate.name === req.params.model);
      if (!model) throw new ApiError(404, "Unknown table");

      const page = Math.max(1, Math.min(100000, Number(req.query.page) || 1));
      const pageSize = Math.max(10, Math.min(100, Number(req.query.pageSize) || 25));
      const search = String(req.query.search ?? "").trim().slice(0, 120);
      const filterField = String(req.query.filterField ?? "").trim();
      const filterValue = String(req.query.filterValue ?? "").trim();
      const sort = sortFieldFor(model, req.query.sort);
      const order = req.query.order === "asc" ? "asc" : "desc";

      const stringFields = model.fields.filter((field) => field.kind === "scalar" && field.type === "String" && !hiddenFields.has(field.name));
      const where: AnyRecord = {};
      if (search && stringFields.length) {
        where.OR = stringFields.map((field) => ({ [field.name]: { contains: search, mode: "insensitive" } }));
      }
      if (filterField && filterValue !== "") {
        const field = model.fields.find((candidate) => candidate.name === filterField && candidate.kind === "scalar");
        if (!field) throw new ApiError(400, "Unknown filter field");
        if (field.type === "Boolean") where[filterField] = filterValue === "true";
        else if (["Int", "Float"].includes(field.type) && Number.isFinite(Number(filterValue))) where[filterField] = Number(filterValue);
        else if (field.type === "DateTime") {
          const date = new Date(filterValue);
          if (!Number.isFinite(date.getTime())) throw new ApiError(400, "Filter value must be a valid date");
          where[filterField] = date;
        } else if (field.type === "String") where[filterField] = { contains: filterValue, mode: "insensitive" };
      }

      const include = relationInclude(model.name);
      const [rows, total] = await Promise.all([
        delegate(prisma, model.name).findMany({
          where,
          ...(include ? { include } : {}),
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: { [sort]: order },
        }),
        delegate(prisma, model.name).count({ where }),
      ]);

      res.json({
        rows: attachRelations(model.name, rows),
        total,
        page,
        pageSize,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        sort,
        order,
      });
    }),
  );

  router.get(
    "/records/:model/:id",
    wrap(async (req, res) => {
      const model = models.find((candidate) => candidate.name === req.params.model);
      if (!model) throw new ApiError(404, "Unknown table");
      const id = idFieldFor(model);
      const row = await delegate(prisma, model.name).findUnique({ where: { [id]: req.params.id } });
      if (!row) throw new ApiError(404, "Record not found");

      let context: AnyRecord | null = null;
      if (model.name === "Sale") {
        const sale = await prisma.sale.findUnique({
          where: { id: row.id },
          select: {
            ...saleListSelect,
            items: {
              take: 100,
              select: {
                id: true, productId: true, quantity: true, width: true, height: true,
                sellingPrice: true, buyingPrice: true, designerCost: true, discount: true, total: true,
                product: { select: { name: true, sku: true, unitType: true } },
              },
            },
            payments: {
              orderBy: { createdAt: "asc" },
              select: {
                id: true, amount: true, method: true, balanceAfter: true, createdAt: true,
                receivedBy: { select: { id: true, name: true } },
              },
            },
          },
        });
        context = { sale };
      }
      if (model.name === "Product") {
        context = {
          stockValue: money((row.currentStock ?? 0) * (row.buyingPrice ?? 0)),
          recentMovements: await prisma.inventoryTransaction.findMany({
            where: { productId: row.id },
            orderBy: { createdAt: "desc" },
            take: 8,
            select: { id: true, transactionType: true, quantity: true, reason: true, performedBy: true, createdAt: true },
          }),
        };
      }

      res.json({ record: publicRecord(row), revision: revision(row), context });
    }),
  );

  router.patch(
    "/records/:model/:id",
    wrap(async (req, res) => {
      const model = models.find((candidate) => candidate.name === req.params.model);
      if (!model) throw new ApiError(404, "Unknown table");
      if (readOnlyModels.has(model.name)) throw new ApiError(400, readOnlyReason[model.name] ?? "This table is read-only");

      const reason = asString(req.body?.reason, { field: "Correction reason", min: 8, max: 1000 })!;
      const changes = req.body?.changes;
      if (!changes || typeof changes !== "object" || Array.isArray(changes) || !Object.keys(changes).length) {
        throw new ApiError(400, "Provide at least one field to change");
      }

      const data: AnyRecord = {};
      for (const [key, value] of Object.entries(changes)) {
        const field = model.fields.find((candidate) => candidate.name === key);
        if (!field) throw new ApiError(400, `Unknown field: ${key}`);
        if (!fieldIsEditable(model, field)) throw new ApiError(400, `${key} is managed automatically or requires the dedicated workflow`);
        data[key] = validateValue(model.name, key, field, value);
      }

      const idName = idFieldFor(model);
      try {
        const result = await prisma.$transaction(
          async (tx) => {
            const table = delegate(tx, model.name);
            const before = await table.findUnique({ where: { [idName]: req.params.id } });
            if (!before) throw new ApiError(404, "Record not found");
            if (req.body.revision && revision(before) !== req.body.revision) {
              throw new ApiError(409, "This record changed while you were editing. Reload it and apply your correction again.");
            }

            const auditChanges: Array<{ field: string; from: unknown; to: unknown }> = [];

            // ---- Sale: keep totals, balance, payment method and the receipt ledger aligned.
            if (model.name === "Sale") {
              if (data.discount !== undefined) {
                const items = await tx.saleItem.findMany({ where: { saleId: before.id }, select: { total: true } });
                const subtotal = money(items.reduce((sum, item) => sum + item.total, 0));
                if (data.discount > subtotal) throw new ApiError(400, "Order discount cannot exceed the item subtotal");
                data.subtotal = subtotal;
                data.total = money(subtotal - data.discount);
              }
              const nextPaid = data.paidAmount !== undefined ? money(Number(data.paidAmount)) : money(before.paidAmount);
              const nextTotal = data.total !== undefined ? Number(data.total) : before.total;
              data.balance = money(nextPaid - nextTotal);
              if (data.paymentMethod !== undefined) {
                data.paymentMethod = nextPaid < nextTotal ? "CREDIT" : data.paymentMethod === "CREDIT" ? "CASH" : data.paymentMethod;
              } else if (data.paidAmount !== undefined) {
                data.paymentMethod = nextPaid < nextTotal ? "CREDIT" : before.paymentMethod === "CREDIT" ? "CASH" : before.paymentMethod;
              }
            }

            // ---- SaleItem: recalculate line total and reconcile material stock.
            if (model.name === "SaleItem") {
              const quantity = data.quantity !== undefined ? Number(data.quantity) : before.quantity;
              if (!(quantity > 0)) throw new ApiError(400, "Quantity must be greater than zero");
              const sellingPrice = data.sellingPrice !== undefined ? Number(data.sellingPrice) : before.sellingPrice;
              const designerCost = data.designerCost !== undefined ? Number(data.designerCost) : before.designerCost ?? 0;
              const discount = data.discount !== undefined ? Number(data.discount) : before.discount;
              if (discount > money(sellingPrice * quantity + designerCost)) throw new ApiError(400, "Line discount cannot exceed the line value");
              const total = money(sellingPrice * quantity + designerCost - discount);
              if (total < 0) throw new ApiError(400, "Line total cannot be negative");
              data.total = total;

              const stockChanged =
                (data.quantity !== undefined && data.quantity !== before.quantity) ||
                (data.width !== undefined && data.width !== before.width) ||
                (data.height !== undefined && data.height !== before.height);
              if (stockChanged) {
                const product = await tx.product.findUnique({
                  where: { id: before.productId },
                  select: { id: true, name: true, unitType: true, isService: true, materialId: true },
                });
                if (product && !(product.isService && !product.materialId)) {
                  const units = (item: AnyRecord) =>
                    product.unitType === "SQFT" && item.width && item.height ? Number(item.width) * Number(item.height) : Number(item.quantity);
                  const delta = round4(
                    units({ quantity, width: data.width ?? before.width, height: data.height ?? before.height }) - units(before),
                  );
                  const targetProductId = product.materialId ?? product.id;
                  if (Math.abs(delta) > 0.00009) {
                    const target = await tx.product.findUnique({
                      where: { id: targetProductId },
                      select: { id: true, name: true, currentStock: true, minimumStockThreshold: true },
                    });
                    if (!target) throw new ApiError(400, "The linked material product no longer exists");
                    if (delta > 0 && target.currentStock + 0.0001 < delta) {
                      throw new ApiError(
                        400,
                        `This correction needs ${delta} more ${target.name} in stock, but only ${target.currentStock} is available. Restock it first or reduce the quantity.`,
                      );
                    }
                    await tx.product.update({
                      where: { id: target.id },
                      data: { currentStock: delta > 0 ? { decrement: delta } : { increment: Math.abs(delta) } },
                    });
                    await tx.inventoryTransaction.create({
                      data: {
                        productId: target.id,
                        transactionType: delta > 0 ? "ADJUSTMENT_OUT" : "ADJUSTMENT_IN",
                        quantity: Math.abs(delta),
                        referenceId: before.saleId,
                        performedBy: `developer:${username}`,
                        reason: `Developer correction: ${reason}`.slice(0, 240),
                      },
                    });
                    const refreshed = await tx.product.findUnique({ where: { id: target.id }, select: { currentStock: true, minimumStockThreshold: true } });
                    if (refreshed) {
                      if (refreshed.currentStock > refreshed.minimumStockThreshold) {
                        await tx.stockAlert.updateMany({
                          where: { productId: target.id, status: { not: "RESOLVED" } },
                          data: { status: "RESOLVED", resolvedAt: new Date() },
                        });
                      } else {
                        const activeAlert = await tx.stockAlert.findFirst({ where: { productId: target.id, status: "UNREAD" } });
                        if (!activeAlert) {
                          await tx.stockAlert.create({
                            data: { productId: target.id, currentStock: refreshed.currentStock, thresholdValue: refreshed.minimumStockThreshold },
                          });
                        }
                      }
                    }
                  }
                }
              }
            }

            // ---- Product stock edits are recorded as an explicit correction movement.
            if (model.name === "Product" && data.currentStock !== undefined && data.currentStock !== before.currentStock) {
              const delta = round4(data.currentStock - before.currentStock);
              await tx.inventoryTransaction.create({
                data: {
                  productId: before.id,
                  transactionType: delta > 0 ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT",
                  quantity: Math.abs(delta),
                  performedBy: `developer:${username}`,
                  reason: `Developer correction: ${reason}`.slice(0, 240),
                },
              });
              if (data.currentStock > (data.minimumStockThreshold ?? before.minimumStockThreshold)) {
                await tx.stockAlert.updateMany({
                  where: { productId: before.id, status: { not: "RESOLVED" } },
                  data: { status: "RESOLVED", resolvedAt: new Date() },
                });
              } else {
                const activeAlert = await tx.stockAlert.findFirst({ where: { productId: before.id, status: "UNREAD" } });
                if (!activeAlert) {
                  await tx.stockAlert.create({
                    data: { productId: before.id, currentStock: data.currentStock, thresholdValue: data.minimumStockThreshold ?? before.minimumStockThreshold },
                  });
                }
              }
            }

            if (model.name === "StockAlert" && data.status === "RESOLVED" && !before.resolvedAt) {
              data.resolvedAt = new Date();
            }

            for (const [key, value] of Object.entries(data)) {
              const prior = before[key];
              const same = prior instanceof Date && value instanceof Date ? prior.getTime() === value.getTime() : prior === value;
              if (!same) auditChanges.push({ field: key, from: publicRecord({ [key]: prior })[key], to: publicRecord({ [key]: value })[key] });
            }

            let after = await table.update({ where: { [idName]: req.params.id }, data });

            // ---- Receipt reconciliation for a sale payment correction.
            if (model.name === "Sale" && data.paidAmount !== undefined) {
              const payments = await tx.salePayment.aggregate({ where: { saleId: before.id }, _sum: { amount: true } });
              const adjustment = money(data.paidAmount - (payments._sum.amount ?? 0));
              if (adjustment !== 0) {
                await tx.salePayment.create({
                  data: {
                    saleId: before.id,
                    amount: adjustment,
                    method: "CORRECTION",
                    balanceAfter: data.balance,
                    receivedById: before.cashierId,
                  },
                });
              }
            }

            // ---- Recalculate the parent sale after a line-item or sale edit.
            if (model.name === "Sale" || model.name === "SaleItem") {
              const saleId = model.name === "Sale" ? before.id : before.saleId;
              const sale = await tx.sale.findUniqueOrThrow({ where: { id: saleId }, include: { items: true } });
              const subtotal = money(sale.items.reduce((sum, item) => sum + item.total, 0));
              if (sale.discount > subtotal) throw new ApiError(400, "Order discount cannot exceed the item subtotal");
              const total = money(subtotal - sale.discount);
              const balance = money(sale.paidAmount - total);
              if (balance < 0 && !sale.customerId) {
                throw new ApiError(
                  400,
                  "This correction leaves the invoice unpaid, and unpaid invoices need a customer. Assign a customer on the sale first.",
                );
              }
              const paymentMethod = balance < 0 ? "CREDIT" : sale.paymentMethod === "CREDIT" ? "CASH" : sale.paymentMethod;
              const updatedSale = await tx.sale.update({ where: { id: saleId }, data: { subtotal, total, balance, paymentMethod } });
              if (model.name === "Sale") after = updatedSale;
            }

            await tx.auditLog.create({
              data: {
                module: PORTAL_MODULE,
                action: "CORRECT_RECORD",
                details: JSON.stringify({
                  developer: username,
                  model: model.name,
                  id: req.params.id,
                  reason,
                  changes: auditChanges,
                }).slice(0, 12000),
              },
            });

            return { record: publicRecord(after), revision: revision(after), changes: auditChanges.length };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        res.json(result);
      } catch (error: any) {
        if (error?.code === "P2034") throw new ApiError(409, "Another user changed related data at the same time. Reload and try again.");
        if (error?.code === "P2003") throw new ApiError(400, "A linked record does not exist. Check the reference.");
        if (error?.code === "P2002") throw new ApiError(409, "A record with this unique value already exists.");
        throw error;
      }
    }),
  );

  // Dedicated, safer payment correction. The generic editor can do this too,
  // but this endpoint returns a clear reconciliation preview and audit entry.
  router.post(
    "/sales/:id/payment",
    wrap(async (req, res) => {
      const reason = asString(req.body?.reason, { field: "Reason", min: 8, max: 1000 })!;
      const paidAmount = Number(req.body?.paidAmount);
      if (!Number.isFinite(paidAmount) || paidAmount < 0) throw new ApiError(400, "Paid amount must be a valid amount of zero or more");
      const requestedMethod = req.body?.method === "BANK" ? "BANK" : req.body?.method === "CASH" ? "CASH" : undefined;
      if (!requestedMethod) throw new ApiError(400, "Choose the method the customer actually used (cash or bank)");

      try {
        const result = await prisma.$transaction(
          async (tx) => {
            const sale = await tx.sale.findUnique({ where: { id: req.params.id } });
            if (!sale) throw new ApiError(404, "Sale not found");
            if (req.body.revision && revision(sale) !== req.body.revision) {
              throw new ApiError(409, "This sale changed while you were reviewing it. Reopen it and try again.");
            }
            const payments = await tx.salePayment.findMany({
              where: { saleId: sale.id },
              orderBy: { createdAt: "asc" },
              select: { amount: true },
            });

            const paid = money(paidAmount);
            const balance = money(paid - sale.total);
            if (balance < 0 && !sale.customerId) {
              throw new ApiError(
                400,
                "This invoice would be left unpaid, and unpaid invoices need a customer. Assign a customer on the sale first.",
              );
            }
            const paymentMethod = balance < 0 ? "CREDIT" : requestedMethod;
            const recorded = money(payments.reduce((sum, payment) => sum + payment.amount, 0));
            const adjustment = money(paid - recorded);

            const updated = await tx.sale.update({
              where: { id: sale.id },
              data: { paidAmount: paid, balance, paymentMethod },
            });
            if (adjustment !== 0) {
              await tx.salePayment.create({
                data: { saleId: sale.id, amount: adjustment, method: "CORRECTION", balanceAfter: balance, receivedById: sale.cashierId },
              });
            }
            await tx.auditLog.create({
              data: {
                module: PORTAL_MODULE,
                action: "CORRECT_PAYMENT",
                details: JSON.stringify({
                  developer: username,
                  model: "Sale",
                  id: sale.id,
                  invoiceNumber: sale.invoiceNumber,
                  reason,
                  paidBefore: sale.paidAmount,
                  paidAfter: paid,
                  adjustment,
                  balanceAfter: balance,
                  method: requestedMethod,
                }).slice(0, 12000),
              },
            });
            return {
              sale: { id: updated.id, invoiceNumber: updated.invoiceNumber, total: updated.total, paidAmount: updated.paidAmount, balance: updated.balance, paymentMethod: updated.paymentMethod },
              adjustment,
              recordedBefore: recorded,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        res.json(result);
      } catch (error: any) {
        if (error?.code === "P2034") throw new ApiError(409, "This sale is busy. Try again.");
        throw error;
      }
    }),
  );

  router.get(
    "/sales",
    wrap(async (req, res) => {
      const search = String(req.query.search ?? "").trim().slice(0, 120);
      const status = String(req.query.status ?? "");
      const page = Math.max(1, Math.min(100000, Number(req.query.page) || 1));
      const pageSize = Math.max(10, Math.min(100, Number(req.query.pageSize) || 25));
      const where: AnyRecord = { ...buildSalesWhere(search) };
      if (status === "unpaid") where.balance = { lt: 0 };
      if (status === "paid") where.balance = { gte: 0 };

      const [rows, total, totals] = await Promise.all([
        prisma.sale.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: saleListSelect,
        }),
        prisma.sale.count({ where }),
        prisma.sale.aggregate({ where, _sum: { total: true, paidAmount: true, balance: true } }),
      ]);
      res.json({
        rows,
        total,
        page,
        pageSize,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        summary: {
          total: money(totals._sum.total ?? 0),
          paid: money(totals._sum.paidAmount ?? 0),
          outstanding: money(Math.abs(totals._sum.balance ?? 0)),
        },
      });
    }),
  );

  router.get(
    "/corrections",
    wrap(async (req, res) => {
      const page = Math.max(1, Math.min(100000, Number(req.query.page) || 1));
      const pageSize = Math.max(10, Math.min(100, Number(req.query.pageSize) || 20));
      const model = String(req.query.model ?? "").trim();
      const search = String(req.query.search ?? "").trim().slice(0, 120);
      const where: AnyRecord = {
        module: PORTAL_MODULE,
        ...(model ? { details: { contains: `"model":"${model}"` } } : {}),
        ...(search ? { OR: [{ details: { contains: search, mode: "insensitive" } }, { action: { contains: search, mode: "insensitive" } }] } : {}),
      };
      const [rows, total] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: { id: true, action: true, details: true, createdAt: true, user: { select: { name: true } } },
        }),
        prisma.auditLog.count({ where }),
      ]);
      res.json({ rows, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) });
    }),
  );

  router.get(
    "/search",
    wrap(async (req, res) => {
      const query = String(req.query.q ?? "").trim().slice(0, 120);
      if (query.length < 2) return res.json({ query, sales: [], customers: [], products: [], users: [] });
      const like = { contains: query, mode: Prisma.QueryMode.insensitive } as const;
      const [sales, customers, products, users] = await Promise.all([
        prisma.sale.findMany({
          where: {
            OR: [
              { invoiceNumber: like },
              { customer: { name: like } },
              { customer: { phone: like } },
              { cashier: { name: like } },
            ],
          },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: saleListSelect,
        }),
        prisma.customer.findMany({
          where: { OR: [{ name: like }, { phone: like }, { email: like }] },
          take: 6,
          select: { id: true, name: true, phone: true, email: true },
        }),
        prisma.product.findMany({
          where: { OR: [{ name: like }, { sku: like }, { barcode: like }] },
          take: 6,
          select: { id: true, name: true, sku: true, currentStock: true, unitType: true },
        }),
        prisma.user.findMany({
          where: { OR: [{ name: like }, { email: like }] },
          take: 5,
          select: { id: true, name: true, email: true, role: true },
        }),
      ]);
      res.json({ query, sales, customers, products, users });
    }),
  );

  router.get(
    "/export/:model",
    wrap(async (req, res) => {
      const model = models.find((candidate) => candidate.name === req.params.model);
      if (!model) throw new ApiError(404, "Unknown table");
      const search = String(req.query.search ?? "").trim().slice(0, 120);
      const stringFields = model.fields.filter((field) => field.kind === "scalar" && field.type === "String" && !hiddenFields.has(field.name));
      const where: AnyRecord = search && stringFields.length
        ? { OR: stringFields.map((field) => ({ [field.name]: { contains: search, mode: "insensitive" } })) }
        : {};
      const rows = await delegate(prisma, model.name).findMany({
        where,
        take: 5000,
        orderBy: { [sortFieldFor(model)]: "desc" },
      });
      const fields = model.fields.filter((field) => field.kind === "scalar" && !hiddenFields.has(field.name)).map((field) => field.name);
      const csv = [
        fields.join(","),
        ...rows.map((row: AnyRecord) => fields.map((field) => csvEscape(row[field])).join(",")),
      ].join("\r\n");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="adzone-${model.name.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(`\uFEFF${csv}`);
    }),
  );

  router.use((_req, res) => {
    res.status(404).json({ error: "Developer API route not found" });
  });

  return router;
}
