import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Info, XCircle } from "lucide-react";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function PageHead({ title, lead, actions, back }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
    <div className="min-w-0 max-w-3xl flex-1 basis-80">
      {back && <Link href={back.href} className="mb-1 inline-block text-xs text-ink2 hover:text-ink hover:underline">← {back.label}</Link>}
      <h1 className="text-2xl leading-tight [overflow-wrap:anywhere]">{title}</h1>
      {lead && <p className="mt-1 text-ink2">{lead}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>;
}
export function Section({ title, note, actions, children, flush, id }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; id?: string }) {
  return <section id={id} className="mb-6 min-w-0 rounded-[10px] border bg-surface">
    {(title || actions) && <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3"><div className="min-w-0"><h2 className="text-[0.95rem]">{title}</h2>{note && <p className="text-xs text-ink2">{note}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>}
    <div className={flush ? "overflow-x-auto" : "p-4"}>{children}</div>
  </section>;
}
export type Tone = "good" | "warn" | "bad" | "info" | "mute";
const TONES: Record<Tone, string> = { good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", info: "bg-accent-soft text-accent", mute: "bg-hover text-ink2" };
export const Badge = ({ tone = "mute", children }: { tone?: Tone; children: ReactNode }) => <span className={cx("inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>;
const STATUS: Record<string, Tone> = { succeeded: "good", active: "good", live: "good", ok: "good", connected: "good", approved: "good", paid: "good", published: "good", sent: "good", pass: "good", selected: "good", converted: "good", conversions: "good",
  failed: "bad", error: "bad", broken: "bad", blocked: "bad", reversed: "bad", canceled: "mute", rejected: "mute", past_due: "bad", unknown: "warn", waiting: "warn", pending: "warn", approval: "warn", awaiting_approval: "warn", paused: "warn", trialing: "info", running: "info", queued: "info", scheduled: "info", open: "info", sending: "info", answered: "info" };
const NAMES: Record<string, string> = { awaiting_approval: "needs approval", approval: "needs approval", fact_check: "fact check", seo_review: "SEO review", quality_review: "quality review", compliance_review: "compliance review", past_due: "past due", rolled_back: "rolled back", trialing: "trial" };
export const Status = ({ s }: { s: string }) => <Badge tone={STATUS[s] ?? "mute"}>{NAMES[s] ?? s.replace(/_/g, " ")}</Badge>;
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-2 px-4 py-8"><CircleDashed aria-hidden className="size-5 text-ink2" /><p className="font-semibold">{title}</p>{children && <div className="max-w-prose text-ink2">{children}</div>}{action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}</div>;
}
const NOTE = { info: [Info, "bg-accent-soft text-accent"], good: [CheckCircle2, "bg-good-soft text-good"], warn: [AlertTriangle, "bg-warn-soft text-warn"], bad: [XCircle, "bg-bad-soft text-bad"] } as const;
export function Notice({ tone = "info", title, children }: { tone?: keyof typeof NOTE; title?: ReactNode; children?: ReactNode }) {
  const [I, c] = NOTE[tone];
  return <div className={cx("mb-4 flex gap-2.5 rounded-[8px] px-3.5 py-2.5", c)}><I aria-hidden className="mt-0.5 size-4 flex-none" /><div className="min-w-0 text-ink">{title && <p className="font-semibold">{title}</p>}{children}</div></div>;
}
export function Stats({ items }: { items: { label: string; value: ReactNode; sub?: ReactNode; href?: string }[] }) {
  return <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border bg-line md:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
    {items.map((i) => <div key={i.label} className="bg-surface px-4 py-3"><dt className="text-xs text-ink2">{i.href ? <Link className="hover:underline" href={i.href}>{i.label}</Link> : i.label}</dt><dd className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums">{i.value}</dd>{i.sub && <dd className="text-xs text-ink2">{i.sub}</dd>}</div>)}
  </dl>;
}
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={cx("block min-w-0", className)}><span className="mb-1 block font-medium">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-ink2">{hint}</span>}</label>;
}
export function Tabs({ base, tabs, active }: { base: string; tabs: [string, string, number?][]; active: string }) {
  return <nav aria-label="Sections" className="mb-5 flex gap-1 overflow-x-auto border-b">{tabs.map(([k, l, n]) => <Link key={k} href={k ? `${base}?tab=${k}` : base} scroll={false} aria-current={active === k ? "page" : undefined} className={cx("-mb-px border-b-2 px-3 py-2 whitespace-nowrap", active === k ? "border-accent font-semibold" : "border-transparent text-ink2 hover:text-ink")}>{l}{n ? <span className="ml-1.5 text-xs text-ink2 tabular-nums">{n}</span> : null}</Link>)}</nav>;
}
/** A share of a limit, which turns amber near it. A score has no limit to run into, so `score` keeps one color. */
export const Meter = ({ value, max, label, score }: { value: number; max: number; label: string; score?: boolean }) => { const p = max > 0 ? Math.min(100, (value / max) * 100) : 0; return <div role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} className="h-1.5 w-full overflow-hidden rounded-full bg-hover"><div className={cx("h-full rounded-full", score ? "bg-accent" : p >= 100 ? "bg-bad" : p >= 80 ? "bg-warn" : "bg-accent")} style={{ width: `${p}%` }} /></div>; };
export const DL = ({ items }: { items: [ReactNode, ReactNode][] }) => <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-5 gap-y-1.5">{items.map(([k, v], i) => <div key={i} className="contents"><dt className="text-ink2">{k}</dt><dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>;
export const Check = ({ name, label, value, defaultChecked, hint }: { name: string; label: ReactNode; value?: string; defaultChecked?: boolean; hint?: ReactNode }) => <label className="flex items-start gap-2.5 py-1"><input type="checkbox" name={name} value={value ?? "yes"} defaultChecked={defaultChecked} className="mt-0.5" /><span className="min-w-0">{label}{hint && <span className="block text-xs text-ink2">{hint}</span>}</span></label>;

const D = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }), T = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
export const date = (d: Date | string | null | undefined) => (d ? D.format(new Date(d)) : "Not yet");
export const time = (d: Date | string | null | undefined) => (d ? `${T.format(new Date(d))} UTC` : "Not yet");
export function ago(d: Date | string | null | undefined) {
  if (!d) return "never"; const s = (Date.now() - new Date(d).getTime()) / 1000, a = Math.abs(s);
  const t = a < 60 ? "a moment" : a < 3600 ? `${Math.round(a / 60)} min` : a < 86400 ? `${Math.round(a / 3600)} h` : `${Math.round(a / 86400)} day${Math.round(a / 86400) === 1 ? "" : "s"}`;
  return s < 0 ? `in ${t}` : `${t} ago`;
}
export const nf = (n: number | null | undefined) => (n == null ? "n/a" : new Intl.NumberFormat("en-US").format(n));
export const plural = (n: number, one: string, many = one + "s") => `${nf(n)} ${n === 1 ? one : many}`;
