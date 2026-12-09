# Adzone POS

Adzone is now structured as a real full-stack Node.js application:

- Next.js frontend (App Router)
- Express API server
- Prisma ORM with PostgreSQL
- JWT authentication
- Environment-driven admin bootstrap
- Transaction-safe sales and inventory updates

## Admin Login

The backend creates or refreshes the configured admin user from `.env` on startup.

- Email: `aathilducky@gmail.com`
- Password: `cyber123/A`

## Local Development

1. Install dependencies:
   `npm install`
2. Start and prepare local PostgreSQL:
   `npm run db:start`
3. Generate the Prisma client:
   `npm run db:generate`
4. Apply the database schema:
   `npm run db:push`
5. Seed starter data:
   `npm run db:seed`
6. Start the app:
   `npm run dev`

Shortcut:

`npm run db:setup`

Notes:

- `npm run db:start` uses the local PostgreSQL service, not Docker.
- It may prompt for your `sudo` password the first time so it can start PostgreSQL and create the local `adzone` database.

The application runs on `http://localhost:3000`.

## Environment Variables

See `.env.example` for the supported variables.

Important values:

- `DATABASE_URL`
- `JWT_SECRET`
- `ADMIN_USER_NAME`
- `ADMIN_USER_EMAIL`
- `ADMIN_USER_PASSWORD`
- `ADMIN_RESET_PASSWORD_ON_BOOT`
- `NEXT_PUBLIC_API_URL`

## Developer Portal

The owner-only correction console lives at `/developer-portal`. It is built for
the mistakes that normally need a database admin: a customer marked as paid
when they did not pay, a wrong quantity, a wrong price, or a wrong receipt
method.

How it is secured:

- Login credentials come from a **separate PostgreSQL database**, configured
  with `DEVELOPER_DATABASE_URL`, `DEVELOPER_USERNAME` and `DEVELOPER_PASSWORD`
  (minimum 16 characters). It never shares accounts with POS users.
- Passwords are stored as bcrypt hashes; sessions are random tokens stored as
  SHA-256 hashes in that developer database and sent in an httpOnly, same-site
  cookie scoped to `/api/developer`.
- Login attempts are rate-limited, all writes require a JSON request with the
  portal header, and cross-site requests are rejected.
- Every correction is written to the main `AuditLog` with the developer, the
  reason, and before/after values.
- Payment receipts and inventory movements are append-only. A payment
  correction adds a reconciling receipt/reversal instead of rewriting history,
  and a stock correction writes an `ADJUSTMENT_IN` / `ADJUSTMENT_OUT` movement.

### One-time setup

1. Create the separate developer database (name from `DEVELOPER_DATABASE_URL`):

   ```bash
   createdb adzone_developer
   ```

   With Docker:

   ```bash
   docker exec -it adzone-postgres createdb -U postgres adzone_developer
   ```

   If the PostgreSQL user is not allowed to create databases, use a separate
   schema in the main database instead:

   ```sql
   CREATE SCHEMA IF NOT EXISTS developer AUTHORIZATION your_db_user;
   ```

   and set `DEVELOPER_DATABASE_URL` to the main database with
   `?schema=developer`. The portal tables still live apart from every POS
   table; a dedicated database remains the stronger option.

2. Add the `DEVELOPER_*` values to the server's `.env` (see `.env.example`).
3. Restart the app. The portal creates its own `DeveloperAccount`,
   `DeveloperSession` and `DeveloperLoginAttempt` tables on first boot — no
   Prisma migration is required.
4. Open `/developer-portal` and sign in with `DEVELOPER_USERNAME` /
   `DEVELOPER_PASSWORD`.

### Production deploy

The portal is part of the normal build. After adding the environment values on
the server:

```bash
git pull
npm install
npm run build
npm run start
```

If the `DEVELOPER_*` variables are missing, the portal returns a clear
"not configured" screen and the rest of the POS keeps running normally.

> Serve production over HTTPS. The session cookie is marked `Secure` in
> production, so login will not stick on a plain HTTP deployment. If the
> server is intentionally HTTP-only, set `DEVELOPER_COOKIE_SECURE=false`.

