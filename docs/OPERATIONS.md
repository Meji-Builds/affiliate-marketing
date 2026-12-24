# Performance and running costs

## Measured

One web process, 32 connections, 6 s for each row, with client, server and database on the same 4 cores. Real servers differ. This shows proportions, not a promise.

| Request | Requests/s | p50 ms | p95 ms | p99 ms | Errors |
|---|---:|---:|---:|---:|---:|
| Published page | 532 | 56 | 87 | 115 | 0 |
| Published page, unchanged | 1,004 | 31 | 39 | 45 | 0 |
| Affiliate redirect, click stored | 730 | 43 | 55 | 69 | 0 |
| Visit beacon, stored | 646 | 48 | 66 | 81 | 0 |
| Landing page, rendered | 224 | 136 | 197 | 309 | 0 |

One worker finished about 175 small jobs a second for one workspace. The web process used about 360 MB after the test. Published pages may be cached for 60 s, so a CDN takes most of that load.

After a worker is killed, its running jobs wait up to 30 s before another worker takes them. If they filled all 6 slots of a workspace, that workspace's other jobs wait too.

## Estimated monthly cost

Estimates to check against current price lists, not quotes.

| Size | Setup | Hosting |
|---|---|---|
| Your own sites | One server with 2 cores and 4 GB, plus off-site backups | $15–40 |
| First 50 customers | Server with 4 cores and 8 GB, managed database, CDN | $80–200 |
| Several hundred customers | Two web servers, two workers, larger managed database | $300–800 |

Also: a domain (about $15 a year), email beyond the provider's free tier, 3% or so in payment fees, and X API access if you use it.

**AI cost per article** = input tokens ÷ 1,000,000 × input price + output tokens ÷ 1,000,000 × output price. An article makes about three calls. Assuming 12,000 tokens in and 6,000 out at $3 and $15 per million, that is about $0.13. The token counts are an assumption, not a measurement. The Costs page shows the real figures once a model runs. Each plan caps AI cost at one cent per credit: $5 on Starter, $30 on Growth, $120 on Scale.
