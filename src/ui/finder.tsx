"use client";
import { useState } from "react";
import { ExternalLink, Loader2, Search } from "lucide-react";
import type { Recommendation } from "@/server/recommend";
import { useReady } from "./client";

const money = (c: number | null, cur: string) => c == null ? null : new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
const per: Record<string, string> = { once: " once", month: " / month", year: " / year" };
export function Finder({ site, examples = [], initial = "" }: { site?: string; examples?: string[]; initial?: string }) {
  const [q, setQ] = useState(initial), [r, setR] = useState<Recommendation>(), [busy, setBusy] = useState(false), [err, setErr] = useState<string>(), ready = useReady();
  async function ask(text: string) {
    setQ(text); setBusy(true); setErr(undefined);
    try { const x = await fetch("/api/public/recommend", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: text, site }) }), j = await x.json(); if (x.ok) setR(j); else setErr(j.error); }
    catch { setErr("The request did not go through. Check your connection and try again."); } setBusy(false);
  }
  const u = r?.understood, got = u ? [u.seats && `${u.seats} ${u.seats === 1 ? "person" : "people"}`, u.budgetCents != null && `up to ${money(u.budgetCents, "USD")}${u.perSeat ? " per person" : ""} a month`, u.freeOnly && "free", u.affordable && !u.budgetCents && "low cost", ...u.categories, ...u.features.map((f) => f.toLowerCase()), ...u.platforms].filter(Boolean) : [];
  const m = r?.matches ?? [], feats = [...new Set(m.slice(0, 4).flatMap((x) => x.product.features))].slice(0, 12);
  return <div>
    <form method="post" onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex flex-wrap gap-2"><label className="sr-only" htmlFor="finder-q">What are you looking for?</label><input id="finder-q" className="field min-h-11 min-w-0 flex-1 basis-72 text-base" value={q} onChange={(e) => setQ(e.target.value)} required minLength={3} maxLength={500} placeholder="Describe what you need, your team size and your budget" /><button className="btn btn-primary min-h-11 px-5" disabled={busy || !ready}>{busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Search aria-hidden className="size-4" />}Find options</button></form>
    {!r && examples.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{examples.map((x) => <button key={x} type="button" disabled={!ready} onClick={() => ask(x)} className="btn btn-sm text-left whitespace-normal">{x}</button>)}</div>}
    <div aria-live="polite">
      {err && <p role="alert" className="mt-4 rounded-[7px] bg-bad-soft px-3 py-2">{err}</p>}
      {r && <div className="mt-6">
        <p className="text-ink2">{got.length ? <>Read as: <span className="text-ink">{got.join(", ")}</span>.</> : "No specific limits were recognised, so results are matched on wording only."} {r.disclosure}</p>
        {!m.length && <p className="mt-4 font-semibold">Nothing in the catalog meets those requirements. {r.catalog_size ? "Try a higher budget or fewer requirements." : "The catalog is empty."}</p>}
        <ol className="mt-4 divide-y border-y">{m.map((x, i) => <li key={x.product.id} className="grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[1fr_auto]">
          <div className="min-w-0"><h3 className="text-base">{i + 1}. {x.product.name} <span className="ml-1 text-xs font-normal text-ink2">{x.product.category} · fit {x.score}/100</span></h3><p className="mt-0.5 text-ink2">{x.product.description}</p>
            {x.reasons.length > 0 && <p className="mt-1.5"><span className="font-medium text-good">Why it fits:</span> {x.reasons.join(". ")}.</p>}{x.concerns.length > 0 && <p className="mt-0.5"><span className="font-medium text-warn">Check first:</span> {x.concerns.join(". ")}.</p>}</div>
          <div className="sm:text-right"><p className="font-semibold tabular-nums">{x.product.price_cents == null ? "See current price" : x.product.price_cents === 0 ? "Free" : `${money(x.product.price_cents, x.product.currency)}${x.product.price_per_seat ? " per user" : ""}${per[x.product.price_period]}`}</p><a href={x.link} rel="sponsored nofollow noopener" target="_blank" className="btn btn-sm mt-2">Visit site<ExternalLink aria-hidden className="size-3.5" /></a><p className="mt-1 text-xs text-ink2">Affiliate link</p></div></li>)}</ol>
        {m.length > 1 && feats.length > 0 && <div className="mt-6 overflow-x-auto"><table className="tbl"><caption className="mb-2 text-left font-semibold">Side by side</caption><thead><tr><th scope="col">Feature</th>{m.slice(0, 4).map((x) => <th scope="col" key={x.product.id}>{x.product.name}</th>)}</tr></thead><tbody><tr><td>Free plan</td>{m.slice(0, 4).map((x) => <td key={x.product.id}>{x.product.free_plan ? "Yes" : "No"}</td>)}</tr><tr><td>User limit</td>{m.slice(0, 4).map((x) => <td key={x.product.id}>{x.product.max_seats ?? "Not stated"}</td>)}</tr>{feats.map((f) => <tr key={f}><td>{f}</td>{m.slice(0, 4).map((x) => <td key={x.product.id}>{x.product.features.includes(f) ? "Yes" : <span className="text-ink2">Not listed</span>}</td>)}</tr>)}</tbody></table></div>}
      </div>}
    </div></div>;
}
