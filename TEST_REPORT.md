# Test report

Run on 24 December 2026: 4 CPU cores, 15 GB memory, Node 22, PostgreSQL 16, Chromium. All products, accounts and payments in the tests are fictional.

| Suite | Result | Covers |
|---|---|---|
| Unit, integration, evaluation | **222 of 222 passed**, about 10 s | Scoring, content checks, encryption, SSRF, tenancy, roles, queue recovery, workflows, budgets, billing, webhook replay, publishing, domains, API |
| Browser | **24 of 24 passed**, about 60 s | Production build, real worker, its own database |
| Load | **0 errors** | See [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| Worker crash | **Passed** | Worker killed with 6 jobs running and 394 waiting. All 400 finished 28 s after a new worker started, and the 6 interrupted ones were recovered |
| Backup and restore | **Passed** | Restored into a new database. Counts and file hashes were identical. Restoring over a filled database is refused |
| Managed-style database | **Passed** | 27 December 2026: 216 tests, then migrate, worker, web, sign-up and owner grant, all with a login that is not a superuser |
| Free single-container setup | **Passed** | 27 December 2026: held to about a tenth of a CPU, over TLS. Ready in 7 s, sign-in 2.8 s, pages under 1 s, about 300 MB of memory. A crashed worker stops the container so the host restarts it |
| CI on GitHub | **[Passed](https://github.com/Meji-Builds/affiliate-marketing/actions/runs/52168384792)** | 27 December 2026: dependency audit, type check, both test suites, production build, and the container image build |

## Acceptance scenario

`tests/e2e/acceptance.spec.ts`, each step done through the screens:

| Step | Evidence |
|---|---|
| 1 Account | Sign-up opens a workspace |
| 2 Catalog | CSV import adds 3 products |
| 3 Niche | Score with every factor explained |
| 4–5 Products and site | Draft site, home page edited and previewed |
| 6–7 Article and approval | Four checks pass. A made-up "we tested it" claim is then added and blocked, and the corrected version approved |
| 8 Deployment | Live site, sitemap and legal pages answer |
| 9 Distribution | Scheduled post sent to the **test** channel |
| 10 Tracking | Visit and click stored; the click id reaches the program's link |
| 11 Conversions | Matched by click id, importing twice counts once, test data stays out of revenue |
| 12 Recommendations | SEO agent proposes work from data |
| 13 Workflow | Edited in the builder, waits for approval, then finishes |
| 14 Profit | Costs and return on cost |
| 15 Subscription | Plan limit enforced, then a **test** payment upgrades the plan |
| 16 Several sites | Second site created |

## Accessibility

axe found no WCAG 2.2 A or AA violations on 40 application and public screens in light and in dark mode, and on 8 published pages. No page scrolls sideways at 375 px. Automated tools find only part of all problems. No screen-reader test was done.

## Generated text

`tests/eval` holds 31 sentences written for this purpose. The checks blocked 18 of 21 false or forbidden claims and flagged none of the 10 honest ones. The same author wrote the rules and the sentences, so expect a lower rate on real model output. The 3 misses are false statements without a figure or trigger phrase, such as an invented feature. That is why a person approves by default. When a model is configured, it also reviews each article for unsupported claims. That review has not been measured.

## Not tested

- Any live service: AI model, Stripe, Paystack, Awin, Impact, Search Console, email or social channels. Requests and answers were tested against local stand-ins built from the public documentation.
- The containers running together: the Compose setup, Caddy and automatic certificates. CI builds the image but does not start it. The same files were run outside a container on 24 December 2026: migrations ran, and web and worker reported healthy.
- Firefox and Safari, screen readers, long-running operation, and load from many machines.
