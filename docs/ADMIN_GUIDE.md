# Owner guide

Grant yourself access once with `npm run admin:grant -- you@example.com`, then open `/admin`.

| Tab | Use it to |
|---|---|
| Overview | See recurring revenue (live payments only), trials, AI spend, tasks due and failures |
| Workspaces | Make a workspace an *owner* workspace without limits, stop one, or choose whose catalog feeds the public product finder |
| Plans | Change prices and limits. Limits apply at once, prices to new checkouts. -1 means no limit |
| Support | Answer customers. They are notified in the app |

**Stop all automation** halts agents, workflows, posts and AI calls in every workspace until you resume.

You cannot open a customer's workspace from here, on purpose. Ask to be invited.

## If something is wrong

| Sign | Do |
|---|---|
| "No background worker" | Start or restart the worker. Waiting work continues |
| Tasks due keeps growing | Add a worker or raise `WORKER_CONCURRENCY` |
| Many failures of one kind | Read the reason under Health in the affected workspace; often an expired token |
| AI spend jumps | Stop automation, then check Costs by agent |
| Payment arrived but plan unchanged | Check webhook deliveries at the provider and send the event again. Repeats are safe |
| An error shows a reference | Search the logs for it |
