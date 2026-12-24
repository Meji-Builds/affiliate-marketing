"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { CheckCircle2, Copy, Loader2, X, XCircle } from "lucide-react";
import type { Res } from "@/server/ctx";

const never = () => () => {};
/** False during server rendering and before hydration, so a form cannot be submitted before its handler exists. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);

export const toast = (r: Pick<Res, "ok" | "message">) => { if (r.message) window.dispatchEvent(new CustomEvent("aos:toast", { detail: r })); };
export function Toasts() {
  const [list, set] = useState<{ id: number; ok: boolean; message?: string }[]>([]);
  useEffect(() => { let n = 0; const f = (e: Event) => { const id = ++n; set((l) => [...l.slice(-3), { id, ...(e as CustomEvent).detail }]); setTimeout(() => set((l) => l.filter((x) => x.id !== id)), 7000); }; window.addEventListener("aos:toast", f); return () => window.removeEventListener("aos:toast", f); }, []);
  return <div role="status" aria-live="polite" className="fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
    {list.map((t) => <div key={t.id} className="flex items-start gap-2.5 rounded-[9px] border bg-surface p-3 shadow-pop">{t.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 flex-none text-good" /> : <XCircle aria-hidden className="mt-0.5 size-4 flex-none text-bad" />}<p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.message}</p><button aria-label="Dismiss" onClick={() => set((l) => l.filter((x) => x.id !== t.id))}><X className="size-4 text-ink2" /></button></div>)}
  </div>;
}
export function useAct() {
  const [pending, start] = useTransition(), router = useRouter();
  const run = (f: () => Promise<Res>, done?: (r: Res) => void) => start(async () => {
    let r: Res; try { r = await f(); } catch { r = { ok: false, message: "The request did not reach the server. Check your connection and try again." }; }
    toast(r); if (r.redirect) { if (/^https?:/.test(r.redirect)) window.location.assign(r.redirect); else router.push(r.redirect); } done?.(r);
  });
  return { pending, run };
}
export function Form({ action, children, submit = "Save", className, inline, reset, variant = "btn-primary", confirm, extra, onDone, keep }: { /** Leaves the surrounding dialog open after success. */ keep?: boolean; action: (f: FormData) => Promise<Res>; children?: ReactNode; submit?: ReactNode; className?: string; inline?: boolean; reset?: boolean; variant?: string; confirm?: string; extra?: ReactNode; onDone?: (r: Res) => void }) {
  const { pending, run } = useAct(), ready = useReady(), ref = useRef<HTMLFormElement>(null), [err, setErr] = useState<string>();
  return <form ref={ref} method="post" className={className ?? (inline ? "flex flex-wrap items-end gap-2" : "grid gap-4")} onSubmit={(e) => {
    e.preventDefault(); const sub = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null, fd = new FormData(e.currentTarget, sub); if (confirm && !window.confirm(confirm)) return; setErr(undefined);
    run(() => action(fd), (r) => { if (r.ok && reset) ref.current?.reset(); if (!r.ok) setErr(r.message); else if (!keep) ref.current?.closest("dialog")?.close(); onDone?.(r); });
  }}>
    {children}
    {err && <p role="alert" className={cx2("rounded-[7px] bg-bad-soft px-3 py-2 text-ink", inline && "order-last w-full")}>{err}</p>}
    <div className="flex flex-wrap items-center gap-2"><button className={`btn ${variant}`} disabled={pending || !ready}>{pending && <Loader2 aria-hidden className="size-4 animate-spin" />}{submit}</button>{extra}</div>
  </form>;
}
const cx2 = (...a: (string | false | undefined)[]) => a.filter(Boolean).join(" ");
export function Act({ action, children, confirm, className = "btn btn-sm", label, disabled }: { action: () => Promise<Res>; children: ReactNode; confirm?: string; className?: string; label?: string; disabled?: boolean }) {
  const { pending, run } = useAct(), ready = useReady();
  return <button type="button" aria-label={label} className={className} disabled={pending || !ready || disabled} onClick={() => { if (!confirm || window.confirm(confirm)) run(action); }}>{pending && <Loader2 aria-hidden className="size-3.5 animate-spin" />}{children}</button>;
}
export function Dialog({ trigger, title, children, className = "btn", wide, open: initial }: { trigger: ReactNode; title: string; children: ReactNode; className?: string; wide?: boolean; open?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), ready = useReady(), [open, setOpen] = useState(!!initial);
  useEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); }, [open]);
  return <>
    <button type="button" className={className} disabled={!ready} onClick={() => setOpen(true)}>{trigger}</button>
    {open && <dialog ref={ref} aria-labelledby={id} onClose={() => setOpen(false)} onMouseDown={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }} className={`max-h-[88vh] w-[min(${wide ? "52rem" : "33rem"},calc(100vw-2rem))] overflow-y-auto rounded-[12px] border bg-surface p-0 text-ink shadow-pop`} style={{ width: `min(${wide ? "52rem" : "33rem"}, calc(100vw - 2rem))` }}>
      <div className="p-5"><div className="mb-4 flex items-center justify-between gap-4"><h2 id={id} className="text-lg">{title}</h2><button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="btn btn-quiet btn-sm"><X className="size-4" /></button></div>{children}</div>
    </dialog>}
  </>;
}
export function CopyBtn({ text, label = "Copy" }: { text: string; label?: string }) {
  const ready = useReady(); return <button type="button" disabled={!ready} className="btn btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(text); toast({ ok: true, message: "Copied" }); } catch { toast({ ok: false, message: "The browser blocked copying. Select the text and copy it by hand." }); } }}><Copy aria-hidden className="size-3.5" />{label}</button>;
}
/** A select that submits its GET form on change, with a button for keyboard and no-script use. */
export function AutoForm({ children, className }: { children: ReactNode; className?: string }) {
  const router = useRouter();
  const go = (f: HTMLFormElement) => { const q = new URLSearchParams(); new FormData(f).forEach((v, k) => { if (v) q.append(k, String(v)); }); router.push(`${location.pathname}?${q}`, { scroll: false }); };
  return <form className={className ?? "flex flex-wrap items-end gap-2"} onChange={(e) => { if ((e.target as HTMLElement).tagName === "SELECT") go(e.currentTarget); }} onSubmit={(e) => { e.preventDefault(); go(e.currentTarget); }}>{children}</form>;
}
/** Searchable multi-select over a list the server already sent. */
export function Pick({ name, options, defaultValue = [], label, hint }: { name: string; options: { id: string; label: string; sub?: string }[]; defaultValue?: string[]; label: string; hint?: string }) {
  const [q, setQ] = useState(""), [on, setOn] = useState(new Set(defaultValue)); const t = q.toLowerCase();
  return <fieldset className="min-w-0"><legend className="mb-1 font-medium">{label} <span className="font-normal text-ink2">({on.size} chosen)</span></legend>{hint && <p className="mb-1 text-xs text-ink2">{hint}</p>}
    {[...on].map((id) => <input key={id} type="hidden" name={name} value={id} />)}
    <div className="rounded-[7px] border border-line2">{options.length > 6 && <input aria-label={`Filter ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} placeholder="Filter" className="w-full rounded-t-[7px] border-b bg-transparent px-3 py-1.5" />}
      <div className="max-h-52 overflow-y-auto p-1.5">{options.filter((o) => !t || `${o.label} ${o.sub ?? ""}`.toLowerCase().includes(t)).map((o) => <label key={o.id} className="flex items-start gap-2.5 rounded px-1.5 py-1 hover:bg-hover"><input type="checkbox" className="mt-0.5" checked={on.has(o.id)} onChange={(e) => setOn((s) => { const n = new Set(s); e.target.checked ? n.add(o.id) : n.delete(o.id); return n; })} /><span className="min-w-0">{o.label}{o.sub && <span className="ml-1.5 text-ink2">{o.sub}</span>}</span></label>)}{!options.length && <p className="px-2 py-1 text-ink2">Nothing to choose from yet.</p>}</div></div>
  </fieldset>;
}
