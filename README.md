# AffiliateOS

Runs affiliate websites from research to payout: score a niche, build the site, write articles that are checked against their sources, publish, track clicks, match commissions and act on the results. Use it for your own sites, or sell it as a multi-tenant service.

Status: a working product with its engine, screens and tests in place. It has not run in production, and no outside service has been called with real credentials. [TEST_REPORT.md](TEST_REPORT.md) shows what was verified and [BLOCKERS.md](BLOCKERS.md) shows what was not.

## Run it locally

Needs Node 22 or later and PostgreSQL 16.

```bash
cp .env.example .env
```

Set `ENCRYPTION_KEY` to the output of `openssl rand -base64 32`, and make the `DATABASE_URL` password match `APP_DB_PASSWORD`. If you have no PostgreSQL, `docker compose up -d db` now starts one. Then:

```bash
npm ci
```
```bash
npm run db:migrate
```
```bash
npm run dev
```
```bash
npm run worker
```

The last two run side by side. Open http://localhost:3000 and create an account. To become the platform owner, without plan limits:

```bash
npm run admin:grant -- you@example.com
```

`npm run db:seed-demo` adds an account with fictional products. Its conversion is stored as test data and never counts as revenue.

## Commands

| Command | Does |
|---|---|
| `npm test` | Unit, integration and guard-evaluation tests. Needs PostgreSQL; `TEST_PG_URL` overrides the address |
| `npm run build` then `npm run test:e2e` | The 16-step acceptance scenario, accessibility, access control and layout in a browser |
| `npm run test:load` | Load test against a local server |
| `npm run bundle` | Bundles the worker and scripts for the container image |
| `npm run db:backup` | Writes and checks a database dump |

## Documents

[User guide](docs/USER_GUIDE.md) · [Owner guide](docs/ADMIN_GUIDE.md) · [API](docs/API.md) · [Architecture](ARCHITECTURE.md) · [Decisions](DECISIONS.md) · [Deployment](DEPLOYMENT.md) · [Security](SECURITY.md) · [Tests](TEST_REPORT.md) · [Costs and performance](docs/OPERATIONS.md) · [Plan](PROJECT_PLAN.md) · [Progress](PROGRESS.md) · [Blockers and limits](BLOCKERS.md)
