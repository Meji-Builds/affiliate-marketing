# Security

This is a self-assessment by the author of the code, backed by tests. It is not an independent audit or penetration test. Get one before you handle customers' payments.

## Controls

| Risk | Control | Tested in |
|---|---|---|
| One customer reading another's data | Row level security, a role that cannot bypass it, references that include the workspace | `tenancy`, `api`, `quality` |
| Stolen passwords and sessions | scrypt; random session tokens stored as hashes; `HttpOnly`, `SameSite=Lax` cookies, `Secure` on HTTPS; other devices signed out on password change | `security`, `quality` |
| Guessing and flooding | Limits on sign-in, sign-up, reset, subscribe, finder, tracking and API | `security`, `api`, `public` |
| Wrong role | Role checked inside every action; owner console returns 404 to others | `tenancy`, `quality` |
| Leaked credentials | Encrypted with AES-256-GCM, bound to workspace and field; never sent back to the browser; left out of exports | `security` |
| Requests to internal systems (SSRF) | Outgoing HTTP refuses private addresses, checks the address actually connected to, and re-checks redirects | `security` |
| Script injection | Escaped output, Markdown without raw HTML, a content policy with per-request nonces, and a stricter one for published sites | `content`, `quality` |
| Uploaded files | Type read from the bytes; SVG refused; served from content hashes | `security` |
| Forged or repeated payment webhooks | Signature checked on the raw body; events applied once; older events cannot overwrite newer state | `money` |
| Instructions hidden in imported content | Passed to the model as marked data, never as instructions; output must match a schema; agents have no tool that acts outside policy | `engine`, `eval` |
| Runaway cost | Reservation before each call; budgets per workspace, agent and plan; emergency stops | `money`, `engine` |
| Customer domains reaching the app | Other hosts are served published sites only | `quality` |

## Found and fixed while testing

- The API and visit-tracking rate limits never triggered, because an object was tested as a boolean.
- A draft preview could deadlock with a deployment.
- The certificate check for custom domains was refused on the proxy's internal host name.

## Known gaps

- No two-factor sign-in or single sign-on.
- Sign-up says when an email address already has an account.
- Published sites served under the app's own address (`/s/...`) share its origin. The content policy allows only the platform's script, but use `SITES_DOMAIN` in production for full separation.
- No malware scan on uploads.
- `ENCRYPTION_KEY` has no rotation tool.
- Audit entries cannot be changed by tenants, but a database administrator can change them.

`npm audit --omit=dev` reported no known vulnerabilities on 24 December 2026. CI repeats it.

Report a problem privately to the operator of the install, not in a public issue.
