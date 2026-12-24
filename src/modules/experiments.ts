import { json, type Tx } from "@/core/db";
import { UserError } from "@/core/errors";
import { audit, emit, notify } from "@/core/platform";
import { deploy } from "./sites";
import { wilson } from "./analytics";
import { pct } from "./util";

/** Sessions needed per arm for 80% power at 5% significance, two-sided. */
export function sampleSize(p: number, relativeLift: number) {
  const q = Math.min(0.999, p * (1 + relativeLift)), m = (p + q) / 2;
  return Math.ceil((1.959964 * Math.sqrt(2 * m * (1 - m)) + 0.841621 * Math.sqrt(p * (1 - p) + q * (1 - q))) ** 2 / (q - p) ** 2);
}
const phi = (z: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp((-z * z) / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
export type Arm = { n: number; k: number };
export type Verdict = { state: "collecting" | "variant" | "control" | "no_difference" | "invalid"; p: number | null; lift: number | null; explain: string };
/** Decides only once both arms reach the planned size, so looking early cannot create a false winner. */
export function evaluate(c: Arm, v: Arm, perArm: number): Verdict {
  const total = c.n + v.n;
  if (total > 200) { const z = Math.abs(c.n - total / 2) / Math.sqrt(total / 4); if (z > 3.9) return { state: "invalid", p: null, lift: null, explain: `Visitors split ${c.n} to ${v.n}, which chance does not explain. The measurement is unreliable, so no result is given.` }; }
  if (Math.min(c.n, v.n) < perArm) return { state: "collecting", p: null, lift: null, explain: `${Math.min(c.n, v.n)} of ${perArm} sessions in the smaller group. No conclusion is drawn before the planned sample.` };
  const a = c.k / c.n, b = v.k / v.n, m = (c.k + v.k) / total, se = Math.sqrt(m * (1 - m) * (1 / c.n + 1 / v.n)), p = se ? 2 * (1 - phi(Math.abs(b - a) / se)) : 1, lift = a ? b / a - 1 : null;
  if (p >= 0.05) return { state: "no_difference", p, lift, explain: `Click rates were ${pct(a)} and ${pct(b)}. A gap this size is common by chance (p = ${p.toFixed(3)}).` };
  return { state: b > a ? "variant" : "control", p, lift, explain: `Click rates were ${pct(a)} and ${pct(b)} (p = ${p.toFixed(3)}). Visitors were assigned at random, so the wording is the likely cause.` };
}
export async function createExperiment(tx: Tx, ws: string, actor: string, i: { siteId: string; name: string; hypothesis: string; variant: string; baseline: number; lift: number }) {
  const v = i.variant.trim(); if (!i.name.trim() || !v || v.length > 40) throw new UserError("Add a name, and a button label of up to 40 characters.");
  if (!(i.baseline > 0 && i.baseline < 1 && i.lift > 0 && i.lift <= 5)) throw new UserError("Enter a baseline rate between 0 and 100% and a positive improvement.");
  if (/\b(free|guarantee|only|hurry|best price|cheapest)\b/i.test(v)) throw new UserError("That label makes a claim or creates urgency. Use a neutral label.");
  const [x] = await tx`insert into experiments (workspace_id, site_id, name, hypothesis, control, variant, baseline_rate, min_effect, sample_per_arm) values (${ws}, ${i.siteId}, ${i.name}, ${i.hypothesis}, 'Visit site', ${v}, ${i.baseline}, ${i.lift}, ${sampleSize(i.baseline, i.lift)}) returning id`;
  await audit(tx, ws, actor, "experiment.create", x.id, i); return x.id as string;
}
export async function startExperiment(tx: Tx, ws: string, actor: string, id: string) {
  const [x] = await tx`select * from experiments where id = ${id} for update`;
  if (x?.status !== "draft") throw new UserError("Only a draft can be started.");
  if ((await tx`select 1 from experiments where site_id = ${x.site_id} and status = 'running'`).length) throw new UserError("Another experiment is running on this website. Finish it first.");
  await tx`update experiments set status = 'running', started_at = now() where id = ${id}`;
  await deploy(tx, ws, actor, x.site_id, `Experiment: ${x.name}`); await audit(tx, ws, actor, "experiment.start", id);
}
/** One visitor counts once per arm-day; a conversion is that visitor clicking any affiliate link. */
export async function results(tx: Tx, id: string) {
  const rows = await tx`select v.variant, count(distinct v.visitor)::int as n, count(distinct v.visitor) filter (where exists (select 1 from clicks c where c.experiment_id = v.experiment_id and c.visitor = v.visitor and c.variant = v.variant and not c.is_bot))::int as k from pageviews v where v.experiment_id = ${id} and not v.is_bot group by v.variant`;
  const arm = (a: string): Arm => { const r = rows.find((x) => x.variant === a); return { n: r?.n ?? 0, k: r?.k ?? 0 }; }, [x] = await tx`select sample_per_arm from experiments where id = ${id}`;
  const control = arm("control"), variant = arm("variant");
  return { control: { ...control, ci: wilson(control.k, control.n) }, variant: { ...variant, ci: wilson(variant.k, variant.n) }, verdict: evaluate(control, variant, x.sample_per_arm) };
}
export async function stopExperiment(tx: Tx, ws: string, actor: string, id: string, status: "stopped" | "rolled_back" | "concluded" = "stopped") {
  const [x] = await tx`select * from experiments where id = ${id} for update`; if (x?.status !== "running") throw new UserError("This experiment is not running.");
  const r = await results(tx, id);
  await tx`update experiments set status = ${status}, ended_at = now(), outcome = ${r.verdict.state}, result = ${json(tx, r)} where id = ${id}`;
  // The next release has no running experiment, so every visitor sees the original label again.
  await deploy(tx, ws, actor, x.site_id, `Experiment ended: ${x.name}`); await audit(tx, ws, actor, `experiment.${status}`, id, r.verdict);
  return r;
}
export async function checkExperiments(tx: Tx, ws: string) {
  for (const x of await tx`select id, name from experiments where status = 'running'`) {
    const r = await results(tx, x.id); if (r.verdict.state === "collecting") continue;
    await tx`update experiments set result = ${json(tx, r)} where id = ${x.id}`;
    const n = await tx`insert into proposals (workspace_id, agent, kind, target_type, target_id, title, rationale, evidence, evidence_level, priority, dedupe_key) values (${ws}, 'conversion_optimization', 'experiment_result', 'experiment', ${x.id}, ${`Decide the experiment "${x.name}"`}, ${r.verdict.explain}, ${json(tx, r)}, 'experiment', 90, ${`experiment:${x.id}`}) on conflict do nothing returning 1`;
    if (n.length) { await notify(tx, ws, { level: "success", title: `Experiment ready to decide: ${x.name}`, body: r.verdict.explain, href: "/app/experiments" }); await emit(tx, ws, "experiment.ready", { experimentId: x.id }); }
  }
}
