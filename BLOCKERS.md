# Blockers and limits

## Needs something from you

| Blocked | Why | Safe alternative in place | To unblock |
|---|---|---|---|
| AI writing | No key | Rule-based writer from catalog facts | Key, model and prices in `.env` |
| Real payments | No Stripe or Paystack account | Test checkout, labelled as such, off unless enabled | Keys and webhook. Test mode first |
| Commissions from Awin and Impact | No publisher accounts | CSV import | Credentials under Integrations |
| Posting to channels | No tokens; Meta, LinkedIn, X and Pinterest review apps | Test channel that keeps posts in an outbox | Approved apps and tokens |
| Email | No sender | Messages kept in the outbox | Resend key and a verified domain |
| Search Console | No service account | CSV import | Service account added to the property |
| Running the containers together, and live SSL | No server or public domain yet | The image builds in CI, and its server and worker were run outside a container | Follow DEPLOYMENT.md on a staging server |

The Render setups (`render.yaml`, free, and `render.paid.yaml`) match Render's schema but have not been deployed. There, each customer domain must be added by hand in Render.

## Not built

- APIs for Amazon, CJ, PartnerStack, ClickBank and Digistore24. Use CSV import.
- Instagram, YouTube and Google Analytics connections.
- AI images and video, and video scripts.
- Competitor monitoring of any kind.
- Charging for use beyond a plan. The limit blocks instead.
- Paid advertising.
- Two-factor sign-in, single sign-on, encryption key rotation.
- White label covers the product name and the website credit, not a custom domain for the app itself.
- Core Web Vitals come only from your own visitors, so a new site shows no data.
- Article text can be written in other languages, but buttons and legal pages on published sites, and the app, are in English.

## Before you launch

- Have a lawyer check the generated privacy, terms and disclosure pages for your countries.
- Read each affiliate program's terms, above all Amazon's on links and prices.
- Get an independent security test.
