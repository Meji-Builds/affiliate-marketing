"use client";
import { useEffect, useRef, useState } from "react";

type Fmt = "int" | "money";
const fmt = (v: number, f: Fmt, cur = "USD") => f === "money" ? new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: v % 100 ? 2 : 0 }).format(v / 100) : new Intl.NumberFormat("en-US").format(v);
const nice = (m: number) => { if (m <= 4) return 4; const p = 10 ** Math.floor(Math.log10(m)); for (const k of [1, 2, 4, 5, 10]) if (m <= k * p) return k * p; return 10 * p; };
const COLORS = ["var(--color-s1)", "var(--color-s2)", "var(--color-s3)"];
const day = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Daily series on one axis, with a crosshair, keyboard reading and a table view. */
export function LineChart({ title, days, series, format = "int", currency }: { title: string; days: string[]; series: { name: string; values: number[] }[]; format?: Fmt; currency?: string }) {
  const [w, setW] = useState(640), box = useRef<HTMLDivElement>(null), [at, setAt] = useState<number | null>(null), H = 200, L = format === "money" ? 58 : 42, R = 10, T = 8, B = 24;
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); if (box.current) o.observe(box.current); return () => o.disconnect(); }, []);
  const max = nice(Math.max(0, ...series.flatMap((s) => s.values))), n = days.length, x = (i: number) => L + (n < 2 ? 0 : (i * (w - L - R)) / (n - 1)), y = (v: number) => T + (1 - v / max) * (H - T - B);
  const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - L) / 78)))), show = at == null ? null : Math.min(n - 1, Math.max(0, at));
  return <figure className="min-w-0">
    <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-semibold">{title}</span>{series.length > 1 && <span className="flex gap-4 text-xs text-ink2">{series.map((s, i) => <span key={s.name} className="inline-flex items-center gap-1.5"><i aria-hidden className="h-0.5 w-3.5" style={{ background: COLORS[i] }} />{s.name}</span>)}</span>}</figcaption>
    <div ref={box} className="relative">
      <svg width="100%" height={H} viewBox={`0 0 ${w} ${H}`} role="img" tabIndex={0} aria-label={`${title}. ${series.map((s) => `${s.name}: total ${fmt(s.values.reduce((a, b) => a + b, 0), format, currency)}`).join(". ")}. Use the arrow keys to read each day.`}
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.round(((e.clientX - r.left - L) / Math.max(1, w - L - R)) * (n - 1))); }} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setAt((a) => Math.min(n - 1, Math.max(0, (a ?? (e.key === "ArrowLeft" ? n : -1)) + (e.key === "ArrowRight" ? 1 : -1)))); } }}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={L} x2={w - R} y1={y(max * f)} y2={y(max * f)} stroke="var(--color-line)" /><text x={L - 8} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill="var(--color-ink2)">{fmt(max * f, format, currency)}</text></g>)}
        {days.map((d, i) => (i % step === 0 && x(i) < w - 24 ? <text key={d} x={x(i)} y={H - 6} textAnchor={i ? "middle" : "start"} fontSize="11" fill="var(--color-ink2)">{day(d)}</text> : null))}
        {series.map((s, k) => <polyline key={s.name} fill="none" stroke={COLORS[k]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />)}
        {show != null && <><line x1={x(show)} x2={x(show)} y1={T} y2={H - B} stroke="var(--color-line2)" />{series.map((s, k) => <circle key={k} cx={x(show)} cy={y(s.values[show])} r="4.5" fill={COLORS[k]} stroke="var(--color-surface)" strokeWidth="2" />)}</>}
      </svg>
      {show != null && <div className="pointer-events-none absolute top-0 z-10 rounded-[7px] border bg-surface px-2.5 py-1.5 text-xs shadow-pop" style={x(show) > w / 2 ? { right: w - x(show) + 10 } : { left: x(show) + 10 }} aria-live="polite"><p className="font-semibold">{day(days[show])}</p>{series.map((s, k) => <p key={k} className="flex items-center gap-1.5 whitespace-nowrap tabular-nums"><i aria-hidden className="size-2 rounded-full" style={{ background: COLORS[k] }} />{s.name}: {fmt(s.values[show], format, currency)}</p>)}</div>}
    </div>
    <details className="mt-1 text-xs"><summary className="w-fit text-ink2 hover:text-ink">Show as table</summary><div className="mt-2 max-h-56 overflow-auto"><table className="tbl"><thead><tr><th>Day</th>{series.map((s) => <th key={s.name} className="n">{s.name}</th>)}</tr></thead><tbody>{days.map((d, i) => <tr key={d}><td>{day(d)}</td>{series.map((s) => <td key={s.name} className="n">{fmt(s.values[i], format, currency)}</td>)}</tr>)}</tbody></table></div></details>
  </figure>;
}
