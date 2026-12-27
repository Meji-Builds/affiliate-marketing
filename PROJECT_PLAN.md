# Project plan

| Phase | Goal | State |
|---|---|---|
| 1 Foundation | Accounts, tenancy, database, queue, policy, security base | Done |
| 2 Core value | Catalog, scoring, websites, content checks, tracking | Done |
| 3 Automation | Agents, workflows, builder, distribution, SEO, experiments | Done, except the connections listed in BLOCKERS.md |
| 4 SaaS | Plans, billing, limits, referrals, API, white label, owner console | Done with a test provider. Live payments untested |
| 5 Hardening | Tests, load, recovery, accessibility, deployment files, documents | Done, except running the containers. The image builds in CI |

## Next, in order

1. Staging server: run the containers, custom domain and SSL.
2. Stripe or Paystack in test mode, end to end.
3. One real affiliate program and one real site, in Assisted mode.
4. AI model with a small budget. Measure its review step against `tests/eval`.
5. Independent security test, then two-factor sign-in.
6. The network or channel API your real use needs first.
