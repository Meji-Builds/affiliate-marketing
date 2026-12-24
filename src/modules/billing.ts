import { hmac, safeEqual, sha256 } from "@/core/crypto";
import { json, system, tenant } from "@/core/db";
import { env } from "@/core/env";
import { PermanentError, UserError } from "@/core/errors";
import { request } from "@/core/http";
import { audit } from "@/core/platform";
import type { Ctx } from "./auth";

export type Plan = { id: string; name: string; price_cents: number; currency: string; interval: "month" | "year"; trial_days: number; entitlements: any; provider_prices: Record<string, string> };
type Status = "trialing" | "active" | "past_due" | "canceled";
/** Every provider's webhooks are reduced to this, so nothing past this file knows which provider was used. */
export type BillingEvent = {
  id: string; type: string; at: Date; workspaceId?: string; subscriptionId?: string;
  subscription?: { planId?: string; status: Status; periodEnd: Date | null; cancelAtPeriodEnd: boolean; customerId?: string };
  invoice?: { externalId: string; amountCents: number; currency: string; status: string; url?: string | null };
};
export interface BillingProvider {
  id: string; label: string; test?: boolean; configured(): boolean;
  checkout(p: Plan, c: Ctx, trial: boolean): Promise<string>;
  changePlan?(subId: string, p: Plan): Promise<void>;
  setCancel(sub: { id: string; customerId: string | null }, cancel: boolean): Promise<void>;
  verify(h: Headers, body: string): BillingEvent[];
}
const back = `/app/billing`;

async function stripe(path: string, form?: Record<string, string | number>, idem?: string) {
  const r = await request(`https://api.stripe.com/v1/${path}`, { method: form ? "POST" : "GET", headers: { authorization: `Bearer ${env.required("STRIPE_SECRET_KEY")}`, "content-type": "application/x-www-form-urlencoded", ...(idem ? { "idempotency-key": idem } : {}) }, body: form ? new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)])).toString() : undefined, maxRedirects: 0 });
  const b = JSON.parse(r.text || "{}"); if (r.status >= 300) throw new UserError(`The payment provider refused the request: ${b.error?.message ?? r.status}`); return b;
}
const S: Record<string, Status> = { trialing: "trialing", active: "active", past_due: "past_due", unpaid: "past_due", paused: "past_due", canceled: "canceled", incomplete_expired: "canceled" };
const stripeProvider: BillingProvider = {
  id: "stripe", label: "Stripe", configured: () => !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET,
  async checkout(p, c, trial) {
    const s = await stripe("checkout/sessions", { mode: "subscription", success_url: `${env.appUrl}${back}?done=1`, cancel_url: `${env.appUrl}${back}`, client_reference_id: c.workspaceId, customer_email: c.email, "line_items[0][quantity]": 1, "line_items[0][price_data][currency]": p.currency.toLowerCase(), "line_items[0][price_data][unit_amount]": p.price_cents, "line_items[0][price_data][recurring][interval]": p.interval, "line_items[0][price_data][product_data][name]": p.name, "subscription_data[metadata][workspace_id]": c.workspaceId, "subscription_data[metadata][plan_id]": p.id, ...(trial && p.trial_days ? { "subscription_data[trial_period_days]": p.trial_days } : {}) });
    return s.url;
  },
  async changePlan(id, p) {
    const sub = await stripe(`subscriptions/${encodeURIComponent(id)}`), product = await stripe("products", { name: p.name });
    await stripe(`subscriptions/${encodeURIComponent(id)}`, { "items[0][id]": sub.items.data[0].id, "items[0][price_data][currency]": p.currency.toLowerCase(), "items[0][price_data][unit_amount]": p.price_cents, "items[0][price_data][recurring][interval]": p.interval, "items[0][price_data][product]": product.id, "metadata[plan_id]": p.id, proration_behavior: "create_prorations" });
  },
  async setCancel(s, cancel) { await stripe(`subscriptions/${encodeURIComponent(s.id)}`, { cancel_at_period_end: String(cancel) }); },
  verify(h, body) {
    const parts = (h.get("stripe-signature") ?? "").split(",").map((x) => x.split("=") as [string, string]), t = parts.find(([k]) => k === "t")?.[1] ?? "";
    const want = hmac("sha256", env.required("STRIPE_WEBHOOK_SECRET"), `${t}.${body}`);
    if (!parts.some(([k, v]) => k === "v1" && safeEqual(v, want))) throw new UserError("Invalid signature", 401);
    if (Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new UserError("Signature is too old", 401);
    const e = JSON.parse(body), o = e.data.object, at = new Date(e.created * 1000), base = { id: e.id, type: e.type, at };
    if (/^customer\.subscription\.(created|updated|deleted)$/.test(e.type)) {
      const end = o.current_period_end ?? o.items?.data?.[0]?.current_period_end, status = e.type.endsWith("deleted") ? "canceled" : S[o.status];
      return status ? [{ ...base, workspaceId: o.metadata?.workspace_id, subscriptionId: o.id, subscription: { planId: o.metadata?.plan_id, status, periodEnd: end ? new Date(end * 1000) : null, cancelAtPeriodEnd: !!o.cancel_at_period_end, customerId: o.customer } }] : [];
    }
    if (e.type === "invoice.paid" || e.type === "invoice.payment_failed") return [{ ...base, subscriptionId: o.subscription ?? o.parent?.subscription_details?.subscription, workspaceId: (o.subscription_details ?? o.parent?.subscription_details)?.metadata?.workspace_id, invoice: { externalId: o.id, amountCents: o.amount_paid || o.amount_due, currency: o.currency.toUpperCase(), status: e.type === "invoice.paid" ? "paid" : "failed", url: o.hosted_invoice_url } }];
    return [];
  },
};

async function paystack(path: string, body?: object) {
  const r = await request(`https://api.paystack.co/${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${env.required("PAYSTACK_SECRET_KEY")}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, maxRedirects: 0 });
  const b = JSON.parse(r.text || "{}"); if (r.status >= 300 || !b.status) throw new UserError(`The payment provider refused the request: ${b.message ?? r.status}`); return b.data;
}
const paystackProvider: BillingProvider = {
  id: "paystack", label: "Paystack", configured: () => !!process.env.PAYSTACK_SECRET_KEY,
  async checkout(p, c) {
    // Paystack plans are fixed at creation, so the key includes the price: a price change makes a new plan.
    const key = `paystack:${p.price_cents}:${p.currency}:${p.interval}`; let code = p.provider_prices[key];
    if (!code) { code = (await paystack("plan", { name: p.name, amount: p.price_cents, currency: p.currency, interval: p.interval === "month" ? "monthly" : "annually" })).plan_code; await system()`update plans set provider_prices = provider_prices || ${json(system(), { [key]: code })} where id = ${p.id}`; }
    return (await paystack("transaction/initialize", { email: c.email, amount: p.price_cents, currency: p.currency, plan: code, callback_url: `${env.appUrl}${back}?done=1`, metadata: { workspace_id: c.workspaceId, plan_id: p.id } })).authorization_url;
  },
  async setCancel(s, cancel) { const d = await paystack(`subscription/${encodeURIComponent(s.id)}`); await paystack(`subscription/${cancel ? "disable" : "enable"}`, { code: s.id, token: d.email_token }); },
  verify(h, body) {
    if (!safeEqual(h.get("x-paystack-signature") ?? "", hmac("sha512", env.required("PAYSTACK_SECRET_KEY"), body))) throw new UserError("Invalid signature", 401);
    // Paystack sends no event id. A redelivery has the same body, so its hash identifies it.
    const e = JSON.parse(body), d = e.data, base = { id: sha256(body), type: e.event, at: new Date(d.paid_at ?? d.updatedAt ?? d.createdAt ?? Date.now()) }, meta = typeof d.metadata === "object" ? d.metadata : null;
    const next = (from: Date) => new Date(from.getTime() + (d.plan?.interval === "annually" ? 366 : 31) * 864e5);
    if (e.event === "charge.success" && d.plan?.plan_code) return [{ ...base, workspaceId: meta?.workspace_id, subscription: { planId: meta?.plan_id, status: "active", periodEnd: next(base.at), cancelAtPeriodEnd: false, customerId: d.customer?.customer_code }, invoice: { externalId: d.reference, amountCents: d.amount, currency: d.currency, status: "paid" } }];
    if (e.event === "subscription.create") return [{ ...base, subscriptionId: d.subscription_code, subscription: { status: "active", periodEnd: d.next_payment_date ? new Date(d.next_payment_date) : null, cancelAtPeriodEnd: false, customerId: d.customer?.customer_code } }];
    if (e.event === "subscription.not_renew") return [{ ...base, subscriptionId: d.subscription_code, subscription: { status: "active", periodEnd: d.next_payment_date ? new Date(d.next_payment_date) : null, cancelAtPeriodEnd: true, customerId: d.customer?.customer_code } }];
    if (e.event === "subscription.disable") return [{ ...base, subscriptionId: d.subscription_code, subscription: { status: "canceled", periodEnd: null, cancelAtPeriodEnd: false, customerId: d.customer?.customer_code } }];
    if (e.event === "invoice.payment_failed") return [{ ...base, subscriptionId: d.subscription?.subscription_code, subscription: { status: "past_due", periodEnd: null, cancelAtPeriodEnd: false, customerId: d.customer?.customer_code } }];
    return [];
  },
};
/** No money moves. Available only when ALLOW_TEST_BILLING=1, and everything it writes is marked as test. */
const testProvider: BillingProvider = {
  id: "test", label: "Test checkout", test: true, configured: () => env.testBilling,
  async checkout(p, c, trial) {
    const at = new Date(), sid = `test_${c.workspaceId}`, end = new Date(at.getTime() + (trial && p.trial_days ? p.trial_days : 31) * 864e5), t = trial && !!p.trial_days;
    await applyEvent("test", { id: `test_${at.getTime()}_${c.workspaceId}`, type: "test.checkout", at, workspaceId: c.workspaceId, subscriptionId: sid, subscription: { planId: p.id, status: t ? "trialing" : "active", periodEnd: end, cancelAtPeriodEnd: false }, invoice: t ? undefined : { externalId: `test_${at.getTime()}_${c.workspaceId}`, amountCents: p.price_cents, currency: p.currency, status: "paid" } });
    return `${back}?done=1`;
  },
  async setCancel() {}, verify() { throw new UserError("The test provider has no webhooks", 404); },
};
export const PROVIDERS: Record<string, BillingProvider> = { stripe: stripeProvider, paystack: paystackProvider, test: testProvider };
export const activeProviders = () => Object.values(PROVIDERS).filter((p) => p.configured());

/** Applies one verified event exactly once. Older events cannot overwrite newer subscription state. */
export async function applyEvent(provider: string, e: BillingEvent): Promise<"applied" | "duplicate" | "unmatched"> {
  return system().begin(async (tx) => {
    const fresh = await tx`insert into webhook_events (provider, event_id, type) values (${provider}, ${e.id}, ${e.type}) on conflict do nothing returning 1`; if (!fresh.length) return "duplicate";
    const cust = e.subscription?.customerId ?? null;
    const [m] = await tx`select s.workspace_id, s.plan_id, s.provider_event_at, s.provider_subscription_id, s.provider from subscriptions s where s.workspace_id = ${e.workspaceId ?? null}::uuid or (s.provider = ${provider} and (s.provider_subscription_id = ${e.subscriptionId ?? null} or s.provider_customer_id = ${cust})) order by (s.workspace_id = ${e.workspaceId ?? null}::uuid) desc nulls last limit 1 for update`;
    // Roll the receipt back when the workspace is unknown, so the provider's retry gets another chance (events can arrive out of order).
    if (!m) { await tx`delete from webhook_events where provider = ${provider} and event_id = ${e.id}`; return "unmatched"; }
    const s = e.subscription, foreign = e.subscriptionId && m.provider === provider && m.provider_subscription_id && m.provider_subscription_id !== e.subscriptionId;
    // A cancellation of a subscription that has already been replaced must not end the new one.
    if (s && !(m.provider === provider && m.provider_event_at && m.provider_event_at > e.at) && !(foreign && s.status === "canceled")) {
      const plan = s.planId && (await tx`select 1 from plans where id = ${s.planId}`).length ? s.planId : m.plan_id;
      await tx`update subscriptions set plan_id = ${plan}, provider = ${provider}, provider_subscription_id = coalesce(${e.subscriptionId ?? null}, case when provider = ${provider} then provider_subscription_id end), provider_customer_id = coalesce(${cust}, case when provider = ${provider} then provider_customer_id end),
        status = ${s.status}, current_period_end = coalesce(${s.periodEnd}, current_period_end), cancel_at_period_end = ${s.cancelAtPeriodEnd}, provider_event_at = ${e.at}, updated_at = now() where workspace_id = ${m.workspace_id}`;
    }
    if (e.invoice) {
      await tx`insert into invoices (workspace_id, provider, external_id, amount_cents, currency, status, is_test, hosted_url, issued_at) values (${m.workspace_id}, ${provider}, ${e.invoice.externalId}, ${e.invoice.amountCents}, ${e.invoice.currency}, ${e.invoice.status}, ${provider === "test"}, ${e.invoice.url ?? null}, ${e.at})
        on conflict (provider, external_id) do update set status = case when invoices.status = 'paid' then 'paid' else excluded.status end, amount_cents = excluded.amount_cents`;
      if (e.invoice.status === "paid" && e.invoice.amountCents > 0 && provider !== "test") await tx`update referrals set status = 'converted', reward_credits = 200 where referred_workspace_id = ${m.workspace_id} and status = 'signed_up'`;
    }
    return "applied";
  });
}
export async function handleWebhook(provider: string, h: Headers, body: string) {
  const p = PROVIDERS[provider]; if (!p || p.test || !p.configured()) throw new UserError("Unknown provider", 404);
  const out = []; for (const e of p.verify(h, body)) out.push(await applyEvent(provider, e)); return out;
}

export const plans = async () => (await system()`select * from plans where active order by sort`) as unknown as Plan[];
export const subscription = async (ws: string) => (await system()`select s.*, p.name as plan_name, p.price_cents from subscriptions s join plans p on p.id = s.plan_id where workspace_id = ${ws}`)[0];
export async function choosePlan(c: Ctx, planId: string, provider: string): Promise<string> {
  if (c.role !== "owner") throw new UserError("Only the workspace owner can change the plan.", 403);
  const plan = (await plans()).find((p) => p.id === planId), prov = PROVIDERS[provider]; if (!plan || plan.price_cents === 0) throw new UserError("Choose a paid plan."); if (!prov?.configured()) throw new UserError("That payment provider is not set up.");
  const s = await subscription(c.workspaceId), live = ["active", "trialing", "past_due"].includes(s.status) && s.provider_subscription_id;
  await tenant(c.workspaceId, (tx) => audit(tx, c.workspaceId, c.actor, "billing.choose_plan", planId, { provider }));
  if (live && s.plan_id === planId && !s.cancel_at_period_end) throw new UserError("You are already on this plan.");
  if (live && s.provider !== "test") {
    const cur = PROVIDERS[s.provider]; if (s.provider !== provider || !cur.changePlan) throw new UserError(`Cancel your current ${cur.label} subscription first. You can then start the new plan.`);
    await cur.changePlan(s.provider_subscription_id, plan); return `${back}?done=1`;
  }
  const [used] = await system()`select 1 from invoices where workspace_id = ${c.workspaceId} union all select 1 from subscriptions where workspace_id = ${c.workspaceId} and provider_subscription_id is not null limit 1`;
  return prov.checkout(plan, c, !used);
}
export async function setCancel(c: Ctx, cancel: boolean) {
  if (c.role !== "owner") throw new UserError("Only the workspace owner can do this.", 403);
  const s = await subscription(c.workspaceId); if (!s?.provider_subscription_id || !["active", "trialing", "past_due"].includes(s.status)) throw new UserError("There is no active subscription.");
  const p = PROVIDERS[s.provider]; if (!p) throw new PermanentError("Unknown provider");
  await p.setCancel({ id: s.provider_subscription_id, customerId: s.provider_customer_id }, cancel);
  await system()`update subscriptions set cancel_at_period_end = ${cancel}, updated_at = now() where workspace_id = ${c.workspaceId}`;
  await tenant(c.workspaceId, (tx) => audit(tx, c.workspaceId, c.actor, cancel ? "billing.cancel" : "billing.resume"));
}
