# Architecture

One codebase, two processes, one database.

```
browser ─► Caddy (TLS) ─► web (Next.js) ─┐
visitors ─► published sites, /go links ──┤
                                         ├─► PostgreSQL (data, queue, workflow state, site files)
                          worker ────────┘        │
                             └─► AI model, networks, channels, email (each optional)
```

## Code

| Path | Holds |
|---|---|
| `src/core` | Database access, queue, policy and budgets, encryption, outgoing HTTP, audit, telemetry |
| `src/modules` | The product: auth, catalog, opportunities, sites, content, SEO, distribution, tracking, analytics, experiments, agents, workflows, billing |
| `src/server` | Request handling: server actions, public API, site serving |
| `src/app`, `src/ui` | Screens and components |
| `src/worker` | The process that runs jobs, schedules and events |
| `db/migrations` | SQL, applied in order and checksummed |

Modules take a database transaction as their first argument. Screens, the API, agents and workflows all call the same functions, so a rule holds everywhere.

## Tenancy

A workspace is the tenant and the billing unit. `tenant(workspaceId, fn)` opens a transaction as `affiliateos_app`, a role that cannot bypass row level security, and sets `app.workspace_id`. Without that setting, no rows are visible. References between tenant tables include the workspace id, so a row cannot point into another workspace. `system()` is the owner role. It is used for sign-in, the queue, site serving, billing webhooks and the owner console.

## Queue and workflows

- Jobs are rows, claimed with `FOR UPDATE SKIP LOCKED`, a 30-second lease and a fencing token. A worker that dies loses its lease and another finishes the job. A worker that was only slow cannot write a stale result.
- Priority rises with waiting time. One workspace holds at most 6 slots, so it cannot starve the others.
- Failures retry with growing delays. A request that may have reached an outside service is never repeated on its own: the post becomes *needs checking* and a person decides.
- Events are written in the same transaction as the change that caused them.
- A workflow run keeps the version it started with. Each step is saved before the next begins.

## Agents and policy

Thirteen agents each have a fixed list of tools. Every action goes through `decide()`, which checks the emergency stops, the automation mode, the plan and the action's risk, and answers *run*, *ask a person* or *refuse*. Newsletters and writes to outside systems always ask. AI calls reserve their worst-case cost against the workspace budget, the agent limit and the plan's credits before they start, then settle at the real cost.

## Content

Research → outline → draft → fact check → search review → quality → compliance → approval → published. Each stage is saved. Without an AI model, drafts are composed from catalog facts by fixed rules. Approval belongs to one revision: an edit removes it.

## Published sites

A deployment builds every page, audits it, and stores it as an unchanging release of content-addressed files. Errors stop the deployment. Going live, and rolling back, moves one pointer. Pages load one script and one stylesheet, and set no cookies.

## Tracking

`/go/<code>` stores the click, adds the click id to the network's parameter and redirects. Programs that forbid redirects get direct links. Commissions come only from imported or synced network reports, matched by click id. Test records are kept apart from revenue, and currencies are never added together.
