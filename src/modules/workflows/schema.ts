import { CronExpressionParser } from "cron-parser";
import { z } from "zod";

export const NODE_TYPES = {
  trigger: { label: "Trigger", group: "Start", handles: ["out"], help: "Starts the workflow by hand, on a schedule or when an event happens." },
  agent: { label: "Run agent", group: "AI", handles: ["out", "error"], help: "Runs one agent with its own tools and limits." },
  condition: { label: "Condition", group: "Logic", handles: ["true", "false"], help: "Sends the run down one of two paths." },
  transform: { label: "Set fields", group: "Logic", handles: ["out", "error"], help: "Builds a new object from earlier results." },
  list: { label: "Filter list", group: "Logic", handles: ["out", "error"], help: "Filters, sorts and shortens a list from an earlier step." },
  delay: { label: "Wait", group: "Logic", handles: ["out"], help: "Pauses the run for a set time. It survives restarts." },
  data: { label: "Data", group: "Data", handles: ["out", "error"], help: "Reads workspace records, or saves a value for later runs." },
  http: { label: "API request", group: "Data", handles: ["out", "error"], help: "Calls an external API. Anything other than GET waits for approval." },
  approval: { label: "Approval", group: "Control", handles: ["approved", "rejected"], help: "Waits for a person to decide." },
  publish: { label: "Publish", group: "Actions", handles: ["out", "error"], help: "Publishes content, deploys a website or schedules a post, within your automation rules." },
  notify: { label: "Notify", group: "Actions", handles: ["out"], help: "Adds a notification." },
  subworkflow: { label: "Run workflow", group: "Control", handles: ["out", "error"], help: "Runs another workflow and waits for its result." },
} as const;
export type NodeType = keyof typeof NODE_TYPES;
export const EVENTS = ["site.created", "site.deployed", "content.ready", "content.published", "conversions.imported", "catalog.changed", "experiment.ready", "approval.decided"] as const;

const s = z.string().max(4000), cfg = {
  trigger: z.object({ mode: z.enum(["manual", "schedule", "event"]).default("manual"), cron: s.default(""), event: s.default("") }),
  agent: z.object({ agent: z.string().min(1, "choose an agent"), input: s.default("{}") }),
  condition: z.object({ left: s.min(1, "add a value to test"), op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists"]).default("eq"), right: s.default("") }),
  transform: z.object({ fields: s.min(2, "add at least one field") }),
  list: z.object({ source: s.min(1, "choose a list"), field: s.default(""), op: z.enum(["any", "eq", "neq", "gt", "lt", "contains"]).default("any"), value: s.default(""), sortBy: s.default(""), limit: z.coerce.number().int().min(1).max(500).default(50) }),
  delay: z.object({ minutes: z.coerce.number().min(1).max(60 * 24 * 90) }),
  data: z.object({ op: z.enum(["list", "count", "recall", "remember"]).default("list"), entity: z.enum(["products", "niches", "sites", "contents", "proposals", "conversions"]).default("products"), status: s.default(""), limit: z.coerce.number().int().min(1).max(500).default(50), key: s.default(""), value: s.default("") }),
  http: z.object({ method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"), url: s.min(1, "add a URL"), headers: s.default("{}"), body: s.default("") }),
  approval: z.object({ title: s.min(1, "say what needs approval"), risk: z.enum(["low", "medium", "high"]).default("medium") }),
  publish: z.object({ action: z.enum(["content.publish", "site.deploy", "social.post"]).default("content.publish"), id: s.min(1, "choose what to publish") }),
  notify: z.object({ title: s.min(1, "add a title"), body: s.default(""), level: z.enum(["info", "success", "warning", "critical"]).default("info") }),
  subworkflow: z.object({ workflowId: s.min(1, "choose a workflow"), input: s.default("{}") }),
} satisfies Record<NodeType, z.ZodType>;
export const CONFIG = cfg;

export type WfNode = { id: string; type: NodeType; name: string; config: Record<string, any>; retries?: number; x: number; y: number };
export type WfEdge = { id: string; source: string; target: string; handle: string };
export type Definition = { nodes: WfNode[]; edges: WfEdge[] };
const shape = z.object({
  nodes: z.array(z.object({ id: z.string().regex(/^[a-z][\w-]{0,39}$/i), type: z.enum(Object.keys(NODE_TYPES) as [NodeType, ...NodeType[]]), name: z.string().trim().min(1).max(80), config: z.record(z.string(), z.any()), retries: z.number().int().min(0).max(8).optional(), x: z.number(), y: z.number() })).min(1).max(60),
  edges: z.array(z.object({ id: z.string(), source: z.string(), target: z.string(), handle: z.string() })).max(200),
});
export const nextCron = (expr: string, from = new Date()) => CronExpressionParser.parse(expr, { currentDate: from, tz: "UTC" }).next().toDate();

/** Returns the normalised definition, or every problem found, in words the builder shows next to the node. */
export function validate(raw: unknown): { ok: true; def: Definition } | { ok: false; problems: { node?: string; message: string }[] } {
  const p = shape.safeParse(raw); if (!p.success) return { ok: false, problems: p.error.issues.slice(0, 10).map((i) => ({ message: `${i.path.join(".")}: ${i.message}` })) };
  const { nodes, edges } = p.data, problems: { node?: string; message: string }[] = [], ids = new Map(nodes.map((n) => [n.id, n]));
  if (ids.size !== nodes.length) problems.push({ message: "Two nodes share an id" });
  const triggers = nodes.filter((n) => n.type === "trigger"); if (triggers.length !== 1) problems.push({ message: "Add exactly one trigger" });
  for (const n of nodes) {
    const c = cfg[n.type].safeParse(n.config); if (!c.success) { problems.push({ node: n.id, message: `${n.name}: ${c.error.issues[0].message}` }); continue; }
    n.config = c.data as any;
    if (n.type === "trigger" && n.config.mode === "schedule") try { const a = nextCron(n.config.cron), b = nextCron(n.config.cron, a); if (b.getTime() - a.getTime() < 5 * 60e3) problems.push({ node: n.id, message: "Schedules can run at most every 5 minutes" }); } catch { problems.push({ node: n.id, message: "The schedule is not a valid cron expression" }); }
    if (n.type === "trigger" && n.config.mode === "event" && !EVENTS.includes(n.config.event)) problems.push({ node: n.id, message: "Choose an event" });
    for (const k of ["input", "headers", "fields"]) if (typeof n.config[k] === "string") try { const v = JSON.parse(n.config[k]); if (typeof v !== "object" || v === null || Array.isArray(v)) throw 0; } catch { problems.push({ node: n.id, message: `${n.name}: ${k} must be a JSON object` }); }
  }
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    const a = ids.get(e.source), b = ids.get(e.target); if (!a || !b) { problems.push({ message: "A connection points to a missing node" }); continue; }
    if (!(NODE_TYPES[a.type].handles as readonly string[]).includes(e.handle)) problems.push({ node: a.id, message: `${a.name} has no "${e.handle}" output` });
    if (b.type === "trigger") problems.push({ node: b.id, message: "Nothing can lead into the trigger" });
    indeg.set(b.id, indeg.get(b.id)! + 1);
  }
  for (const n of nodes) if (n.type !== "trigger" && !indeg.get(n.id)) problems.push({ node: n.id, message: `${n.name} is not connected` });
  const q = nodes.filter((n) => !indeg.get(n.id)).map((n) => n.id), left = new Map(indeg); let seen = 0;
  while (q.length) { const x = q.pop()!; seen++; for (const e of edges) if (e.source === x && left.has(e.target)) { left.set(e.target, left.get(e.target)! - 1); if (!left.get(e.target)) q.push(e.target); } }
  if (seen < nodes.length) problems.push({ message: "The connections form a loop" });
  return problems.length ? { ok: false, problems } : { ok: true, def: { nodes, edges } as Definition };
}

const lookup = (path: string, scope: any) => path.split(".").reduce((o, k) => (o != null && Object.prototype.hasOwnProperty.call(Object(o), k) ? o[k] : undefined), scope);
/** Fills {{path}} from earlier results. This is a lookup, never code. A lone placeholder keeps its type. */
export function fill(t: string, scope: object): any {
  const one = t.match(/^\{\{\s*([\w.-]+)\s*\}\}$/); if (one) return lookup(one[1], scope);
  return t.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, p) => { const v = lookup(p, scope); return v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); });
}
/** Parses first, then fills, so text from earlier steps can never change the JSON structure. */
export const fillJson = (t: string, scope: object): any => { const walk = (v: any): any => typeof v === "string" ? fill(v, scope) : Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v; return walk(JSON.parse(t || "{}")); };
export function compare(a: any, op: string, b: any): boolean {
  const x = Number(a), y = Number(b), numeric = a !== "" && b !== "" && a != null && b != null && Number.isFinite(x) && Number.isFinite(y);
  switch (op) {
    case "any": return true; case "exists": return a != null && a !== "" && !(Array.isArray(a) && !a.length);
    case "eq": return numeric ? x === y : String(a ?? "") === String(b ?? ""); case "neq": return !compare(a, "eq", b);
    case "contains": return Array.isArray(a) ? a.some((v) => String(v) === String(b)) : String(a ?? "").toLowerCase().includes(String(b).toLowerCase());
    default: return numeric && (op === "gt" ? x > y : op === "gte" ? x >= y : op === "lt" ? x < y : x <= y);
  }
}
