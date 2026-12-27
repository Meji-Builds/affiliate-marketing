# Deployment

CI builds the image on every push to `main`. The Compose setup and the proxy with automatic certificates have not been run yet (see [BLOCKERS.md](BLOCKERS.md)). Try them on a staging server first.

## One server

Needs Docker, 2 CPU cores, 4 GB memory, and ports 80 and 443 open.

1. Point `app.example.com` and, for published sites, `*.sites.example.com` at the server. A separate domain for sites is safer.
2. Create `.env` from `.env.example`. Set `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `ENCRYPTION_KEY`, `APP_URL=https://app.example.com`, `APP_HOST=app.example.com`, `SITES_DOMAIN=sites.example.com` and `ACME_EMAIL`. Use letters and digits in the passwords, because they become part of a URL.
3. Start everything. Migrations run first.

```bash
docker compose --profile app up -d --build
```

4. Create your account in the app, then make it the owner:

```bash
docker compose exec worker node dist/grant-admin.mjs you@example.com
```

Caddy gets a certificate for a host only when the app confirms it. Never set `ALLOW_TEST_BILLING` in production.

Any host that runs a container and PostgreSQL 16 works. You need one web process, one worker process and `TRUSTED_PROXIES` set to the number of proxies in front. Workers can be added freely.

### Free, for trying it out

`render.yaml` runs the app and the worker in one free Render service. The database is a free Neon project. Neither asks for a card according to their own pages (read December 2026). The start command was rehearsed locally at a tenth of a CPU, over an encrypted connection. It has not been deployed yet.

1. Create a project at neon.com. Choose PostgreSQL 16 if offered, and a region near Frankfurt. Press **Connect** and copy the connection string.
2. In Render choose **New → Blueprint**, connect this repository and pick `main`.
3. Render asks for three values: `DATABASE_SYSTEM_URL` (the Neon string), `OWNER_EMAIL` and `OWNER_PASSWORD` (at least 10 characters). Deploy.
4. Sign in with that email and password. Then copy `ENCRYPTION_KEY` from the service's Environment page to a password manager, and delete `OWNER_PASSWORD` there.

If Render does not accept a Blueprint without a card, create a **Web Service** instead: this repository, Docker, the Free plan, Docker command `node dist/start.mjs`, and the variables from `render.yaml`. Generate the two secrets with `openssl rand -base64 32`.

Limits:

- It sleeps after 15 minutes without visitors, and the next visit takes about a minute. Schedules, posts and syncs stop while it sleeps and catch up when it wakes.
- **Do not publish real websites on it.** While it sleeps, Render tells search engines not to index anything on it, and visitors wait.
- Neon's free plan includes 100 compute hours a month. Do not keep the service awake with a ping tool, because that uses them up.
- Sign-ups are closed. Invite people under Settings → Members, or remove `SIGNUPS` to open them.
- There is no shell and Render keeps no backups. Use `scripts/backup.sh` with the Neon address.

Your data moves with the database: point any paid setup at the same address and the same `ENCRYPTION_KEY` and `APP_DB_PASSWORD`.

### Render, paid

`render.paid.yaml` creates the web app, the worker and the database together. It has been checked against Render's published schema, and the same commands were rehearsed locally on a database without superuser rights. It has not been deployed yet.

Cost with the plans in the file: web $7, worker $7, database $6, plus $1.50 for 5 GB of storage, so about $21.50 a month (prices read December 2026). Change the region in the file before the first deployment if Frankfurt is far from your visitors. It cannot be changed later.

1. In the Render dashboard choose **New → Blueprint**, connect this repository and pick the `main` branch. Set **Blueprint Path** to `render.paid.yaml`.
2. Check the list and the price it shows, then choose **Deploy Blueprint**.
3. Open the environment group `affiliateos-settings` and copy `ENCRYPTION_KEY` to a password manager. Without it, saved credentials cannot be read after a restore.
4. Open the web service's address and create your account at once. Then open the web service's **Shell** page and make yourself the owner:

```bash
node dist/grant-admin.mjs you@example.com
```

- **Your own address:** add the domain to the web service in Render, then add `APP_URL=https://app.example.com` to `affiliateos-settings`.
- **Domains of published sites:** besides the check in the app, add each domain to the web service in Render, which then issues its certificate. The Hobby plan includes 2 domains, and more cost $0.25 a month each. If you sell to many customers who bring their own domains, use the one-server setup above, where certificates are automatic.
- **Optional services:** add the keys under "Activate live services" to `affiliateos-settings`.
- **Backups:** Render can restore the database to any moment in the last 3 days (7 on its Pro plan). Take your own copies as well.
- **Updates:** a push to `main` deploys after CI passes. Migrations run first.
- **Memory:** both services have 512 MB. Move to the next plan if Render reports memory limits.

### Vercel

Vercel can serve the web app but not the worker, which must run all the time. Without a worker nothing is drafted, scheduled or synced. So you need three parts:

1. A PostgreSQL 16 database that both can reach.
2. The web app on Vercel, with at least `DATABASE_SYSTEM_URL`, `DATABASE_URL`, `ENCRYPTION_KEY`, `APP_URL` and `TRUSTED_PROXIES=1`. Set a low `DB_POOL`, such as 3, because every instance opens its own connections.
3. The worker on a host that runs containers, with the same settings and the command `node dist/worker.mjs`. Run `node dist/migrate.mjs` there first, with `APP_DB_PASSWORD` set.

One host for all three parts is simpler. This split has not been tested. A page titled "Setup needed" lists required settings that are missing.

## Activate live services

| Service | Set | Then |
|---|---|---|
| AI model | `AI_PROVIDER`, `AI_MODEL`, the key, `AI_PRICE_INPUT`, `AI_PRICE_OUTPUT` | Set each workspace's budget under Costs |
| Email | `RESEND_API_KEY`, `EMAIL_FROM` | Verify the sending domain first |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Webhook to `/api/webhooks/stripe`: checkout, subscription and invoice events. Start with test keys |
| Paystack | `PAYSTACK_SECRET_KEY` | Webhook to `/api/webhooks/paystack`. Set plan currencies your account supports |
| Networks and channels | In the app, under Integrations | Each workspace adds its own |
| Traces | `OTEL_EXPORTER_OTLP_ENDPOINT` | Web and worker send spans over HTTP |

## Watch

- `/api/health/live`: the process answers. `/api/health/ready`: 503 without a database, `degraded` without a worker. Alert on both.
- The owner console shows due and failed tasks. Logs are one JSON object per line.

## Update and roll back

Back up, deploy the new image, let migrations run. Migrations only move forward. To undo one, restore the backup. Customers' websites have their own one-click rollback.

## Backup and recovery

Run `scripts/backup.sh` daily and copy the file off the server. Store `ENCRYPTION_KEY` separately. To recover:

1. Create an empty database and run `scripts/restore.sh <file> <url>`.
2. Run migrations with `APP_DB_PASSWORD` set.
3. Start one worker and check `/api/health/ready` and one published site.
4. Move traffic.

With daily dumps you can lose up to a day. Use a managed database with point-in-time recovery if that is too much. Practise the restore every quarter.
