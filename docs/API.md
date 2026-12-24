# API

The full list with every field is generated from the code, so it cannot fall behind: open `/docs/api` for reading or `/api/openapi.json` for tools.

Create a key under Settings → API keys (needs a plan with API access). Keys are read-only unless you allow writing.

```bash
curl "$APP_URL/api/v1/products?limit=20" -H "Authorization: Bearer $AFFILIATEOS_KEY"
```

```bash
curl -X POST "$APP_URL/api/v1/contents" -H "Authorization: Bearer $AFFILIATEOS_KEY" -H "Content-Type: application/json" -H "Idempotency-Key: article-42" -d '{"website_id":"…","kind":"comparison","keyword":"taskly vs planforge"}'
```

- Amounts are integers in the smallest unit. Times are UTC.
- Lists return `data` and `next_cursor`.
- Send an `Idempotency-Key` with every POST. A repeat within 7 days returns the first answer.
- Errors: `{"error":{"message":"…"}}` with 400, 401, 403, 404, 405, 413, 422, 429 or 500.
- 120 requests a minute for each key.
- The API cannot approve or publish. That stays with people, or with the workspace's automation rules.
