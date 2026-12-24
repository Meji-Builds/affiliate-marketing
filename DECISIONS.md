# Decisions

| Decision | Why | Cost, and when to revisit |
|---|---|---|
| PostgreSQL as queue and workflow engine, not Temporal or Redis | A job, its data and its events commit together. One service to run and back up. Measured at about 175 small jobs a second on one worker | Revisit past a few hundred jobs a second |
| Modular monolith | One person can run it, and one transaction can span modules | Split the worker by job type first |
| Row level security plus a second database role | A forgotten filter returns nothing instead of another customer's data | Each tenant request is a transaction |
| Site files in PostgreSQL | Release, rollback and backup are atomic | Put a CDN in front for traffic. Move blobs to object storage when the database passes tens of GB |
| Deterministic writer when no AI model is set | The product works, and can be tested, without credentials or spend | Drafts are plain |
| The product finder is rule-based and never sees commission | Suitability can be explained and tested | It understands fewer phrasings than a model |
| AI cost reserved at worst case first | A budget cannot be overshot by parallel calls | A failed call keeps its reservation, which can overstate cost |
| 1 AI credit = 1 US cent of model cost | Usage, plan limits and margin use one unit | Changing model prices needs a change in `.env` |
| Daily visitor code, no cookies | No consent banner needed for measurement in most places (get local advice) | A returning visitor counts again the next day |
| Fixed sample size for A/B tests | Prevents stopping early on noise | Small sites wait long for an answer |
| Unproven domains can be claimed by several workspaces | Nobody can block a domain they do not own. Only DNS proof activates it | |
| Pull official APIs or CSV; no scraping | Network terms | Some facts must be entered by hand |
| Paid advertising is not built | The brief asked for it off by default with hard controls. Leaving it out is the safest form of that | Needs its own approval and spending design |
