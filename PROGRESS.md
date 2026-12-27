# Progress

**24 December 2026**

- Engine: tenancy, queue, workflows, agents, budgets, content, sites, tracking, billing.
- Application: every workspace screen, public product finder, published sites, embeddable finder, owner console, API with generated description.
- Operations: container image, Compose, proxy with on-demand certificates, CI, backup and restore, demo data, load test, tracing.

Bugs found by looking at the running product, all fixed:

- Buttons on every published site were invisible, because the page's own security policy refused the accent color.
- Creating a workflow led to a page that did not exist.
- API and tracking rate limits did not work.
- Previewing a draft could make a deployment fail.
- Certificates for custom domains could never have been issued.
- Small jobs waited up to half a second for a free slot.
- Two pages scrolled sideways on a phone.
- The container image could not have been built, because its build context left out a file the type check needs.

What comes next is in [PROJECT_PLAN.md](PROJECT_PLAN.md).
