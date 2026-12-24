"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, BookOpen, CircleCheck, FileText, FlaskConical, Gauge, Globe, HeartPulse, Image as Img, LayoutDashboard, LifeBuoy, Link2, LogOut, Menu, Megaphone, Package, Plug, Receipt, Search, Settings, ShieldCheck, Target, TrendingUp, Users, Wallet, Workflow, X, Command, OctagonX } from "lucide-react";
import { NAV } from "./nav";
import { useAct, useReady } from "./client";
import { Mark } from "./brand";
import { signOut, setTheme, switchTo } from "@/server/actions/auth";

const ICON: Record<string, any> = { Overview: LayoutDashboard, Approvals: CircleCheck, Opportunities: Target, Products: Package, Websites: Globe, Content: FileText, Media: Img, SEO: Gauge, Campaigns: Megaphone, Links: Link2, Experiments: FlaskConical, Revenue: TrendingUp, Costs: Wallet, Reports: BookOpen, Agents: Users, Workflows: Workflow, Integrations: Plug, Health: HeartPulse, Billing: Receipt, Settings, Support: LifeBuoy };
type User = { name: string; email: string; theme: string; admin: boolean; workspaceId: string; role: string };
type P = { user: User; brand: string; workspaces: { id: string; name: string }[]; approvals: number; unread: number; stopped: string | null; children: React.ReactNode };

export function Shell({ user, brand, workspaces, approvals, unread, stopped, children }: P) {
  const path = usePathname(), router = useRouter(), [menu, setMenu] = useState(false), [palette, setPalette] = useState(false), [help, setHelp] = useState(false), ready = useReady(), { run } = useAct(), g = useRef(0);
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    const keys = Object.fromEntries(NAV.flatMap((x) => x.items).filter((x) => x.key).map((x) => [x.key!, x.href]));
    const f = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => !v); return; }
      const t = e.target as HTMLElement; if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input,textarea,select,[contenteditable],dialog")) return;
      if (e.key === "/") { e.preventDefault(); setPalette(true); } else if (e.key === "?") setHelp(true);
      else if (e.key === "g" && Date.now() - g.current > 1200) g.current = Date.now();
      else if (Date.now() - g.current < 1200 && keys[e.key]) { g.current = 0; router.push(keys[e.key]); }
    };
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f);
  }, [router]);
  const on = (h: string) => (h === "/app" ? path === h : path === h || path.startsWith(h + "/"));
  const nav = <nav aria-label="Main" className="flex-1 overflow-y-auto px-2.5 pb-4">{NAV.map((s) => <div key={s.group} className="mt-3 first:mt-1">{s.group && <p className="px-2.5 pb-1 text-xs text-ink2">{s.group}</p>}{s.items.map((i) => { const I = ICON[i.label]; return <Link key={i.href} href={i.href} aria-current={on(i.href) ? "page" : undefined} className={`flex items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 ${on(i.href) ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-hover"}`}><I aria-hidden className="size-4 flex-none" strokeWidth={1.8} />{i.label}{i.label === "Approvals" && approvals > 0 && <span className="ml-auto rounded-full bg-warn-soft px-1.5 text-xs font-semibold text-warn tabular-nums">{approvals}</span>}</Link>; })}</div>)}
    {user.admin && <div className="mt-3 border-t pt-3"><Link href="/admin" className="flex items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 hover:bg-hover"><ShieldCheck aria-hidden className="size-4" strokeWidth={1.8} />Platform admin</Link></div>}</nav>;
  const top = <div className="px-3.5 pt-4 pb-2"><Link href="/app" className="flex items-center gap-2 font-semibold tracking-tight"><Mark />{brand}</Link>
    <label className="mt-3 block"><span className="sr-only">Workspace</span><select className="field truncate" value={user.workspaceId} disabled={!ready} onChange={(e) => e.target.value === "new" ? router.push("/app/settings?tab=workspaces") : run(() => switchTo(e.target.value))}>{workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}<option value="new">Add a workspace…</option></select></label></div>;
  return <div className="lg:grid lg:min-h-dvh lg:grid-cols-[14.5rem_minmax(0,1fr)]">
    <a href="#main" className="btn btn-primary sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50">Skip to content</a>
    <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-surface lg:flex">{top}{nav}</aside>
    {menu && <div className="fixed inset-0 z-40 lg:hidden"><button aria-label="Close menu" className="absolute inset-0 bg-black/45" onClick={() => setMenu(false)} /><div className="relative flex h-full w-72 max-w-[85vw] flex-col bg-surface"><button aria-label="Close menu" className="btn btn-quiet absolute top-3 right-2" onClick={() => setMenu(false)}><X className="size-4" /></button>{top}{nav}</div></div>}
    <div className="min-w-0">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-surface px-3 sm:px-5">
        <button className="btn btn-quiet px-2 lg:hidden" aria-label="Open menu" disabled={!ready} onClick={() => setMenu(true)}><Menu className="size-5" /></button>
        <button className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[7px] border border-line2 px-3 text-left text-ink2 hover:bg-hover sm:max-w-sm" disabled={!ready} onClick={() => setPalette(true)}><Search aria-hidden className="size-4 flex-none" /><span className="truncate">Search or jump to</span><kbd className="ml-auto hidden font-sans text-xs sm:block">Ctrl K</kbd></button>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/app/notifications" className="btn btn-quiet relative px-2" aria-label={`Notifications, ${unread} unread`}><Bell className="size-[1.15rem]" />{unread > 0 && <span className="absolute top-0.5 right-0 min-w-4 rounded-full bg-accent px-1 text-center text-[0.65rem] leading-4 font-semibold text-on-accent tabular-nums">{unread > 99 ? "99+" : unread}</span>}</Link>
          <UserMenu user={user} openHelp={() => setHelp(true)} />
        </div>
      </header>
      {stopped && <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-bad-soft px-5 py-2"><OctagonX aria-hidden className="size-4 text-bad" /><span><strong>Automation is stopped.</strong> {stopped}</span><Link className="lnk" href="/app/settings?tab=automation">Review</Link></div>}
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[86rem] px-4 py-6 outline-none sm:px-6">{children}</main>
    </div>
    {palette && <Palette close={() => setPalette(false)} />}{help && <Shortcuts close={() => setHelp(false)} />}
  </div>;
}
function UserMenu({ user, openHelp }: { user: User; openHelp: () => void }) {
  const [open, set] = useState(false), box = useRef<HTMLDivElement>(null), { run } = useAct(), ready = useReady();
  useEffect(() => { if (!open) return; const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) set(false); }; window.addEventListener("pointerdown", f); window.addEventListener("keydown", f); return () => { window.removeEventListener("pointerdown", f); window.removeEventListener("keydown", f); }; }, [open]);
  const item = "flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left hover:bg-hover";
  return <div ref={box} className="relative"><button className="btn btn-quiet px-2" disabled={!ready} aria-expanded={open} aria-label="Account" onClick={() => set(!open)}><span className="grid size-7 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent uppercase">{user.name.slice(0, 1)}</span></button>
    {open && <div className="absolute right-0 z-40 mt-1 w-60 rounded-[10px] border bg-surface p-1.5 shadow-pop"><div className="px-2.5 py-1.5"><p className="truncate font-semibold">{user.name}</p><p className="truncate text-xs text-ink2">{user.email}</p><p className="text-xs text-ink2">Role: {user.role}</p></div>
      <div className="my-1 flex gap-1 border-y py-1.5" role="group" aria-label="Theme">{["system", "light", "dark"].map((t) => <button key={t} aria-pressed={user.theme === t} className={`flex-1 rounded-[6px] py-1 text-xs capitalize ${user.theme === t ? "bg-accent-soft font-semibold text-accent" : "hover:bg-hover"}`} onClick={() => run(() => setTheme(t))}>{t}</button>)}</div>
      <Link className={item} href="/app/settings?tab=account" onClick={() => set(false)}><Settings aria-hidden className="size-4" />Your account</Link><button className={item} onClick={() => { set(false); openHelp(); }}><Command aria-hidden className="size-4" />Keyboard shortcuts</button><button className={item} onClick={() => run(signOut)}><LogOut aria-hidden className="size-4" />Sign out</button></div>}
  </div>;
}
type Hit = { href: string; label: string; kind: string };
const COMMANDS: Hit[] = [...NAV.flatMap((g) => g.items.map((i) => ({ href: i.href, label: i.label, kind: "Page" }))), { href: "/app/content?new=1", label: "Create an article", kind: "Action" }, { href: "/app/websites?new=1", label: "Create a website", kind: "Action" }, { href: "/app/products?tab=import", label: "Import products", kind: "Action" }, { href: "/app/revenue?tab=import", label: "Import conversions", kind: "Action" }, { href: "/app/settings?tab=automation", label: "Emergency stop", kind: "Action" }];
function Palette({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [q, setQ] = useState(""), [found, setFound] = useState<Hit[]>([]), [i, setI] = useState(0), router = useRouter();
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { setI(0); if (q.trim().length < 2) { setFound([]); return; } const c = new AbortController(), t = setTimeout(() => fetch(`/app/search?q=${encodeURIComponent(q)}`, { signal: c.signal }).then((r) => r.json()).then((r) => setFound(r.hits ?? [])).catch(() => {}), 160); return () => { c.abort(); clearTimeout(t); }; }, [q]);
  const list = [...COMMANDS.filter((x) => x.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, q ? 6 : 9), ...found], go = (h: Hit) => { ref.current?.close(); router.push(h.href); };
  return <dialog ref={ref} onClose={close} aria-label="Search" onMouseDown={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }} className="mt-[12vh] w-[min(36rem,calc(100vw-2rem))] rounded-[12px] border bg-surface p-0 text-ink shadow-pop" style={{ width: "min(36rem, calc(100vw - 2rem))" }}>
    <input autoFocus role="combobox" aria-expanded aria-controls="palette" aria-activedescendant={list[i] ? `hit-${i}` : undefined} aria-label="Search pages, products, websites and content" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages, products, websites and content" className="w-full border-b bg-transparent px-4 py-3.5 text-base outline-none" onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(list.length - 1, x + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); } else if (e.key === "Enter" && list[i]) { e.preventDefault(); go(list[i]); } }} />
    <ul id="palette" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">{list.map((h, k) => <li key={h.href + h.label} id={`hit-${k}`} role="option" aria-selected={k === i} onMouseMove={() => setI(k)} onClick={() => go(h)} className={`flex cursor-pointer items-center justify-between gap-4 rounded-[7px] px-3 py-2 ${k === i ? "bg-hover" : ""}`}><span className="truncate">{h.label}</span><span className="text-xs text-ink2">{h.kind}</span></li>)}{!list.length && <li className="px-3 py-3 text-ink2">Nothing matches &quot;{q}&quot;.</li>}</ul>
  </dialog>;
}
function Shortcuts({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { ref.current?.showModal(); }, []); const K = ({ children }: { children: string }) => <kbd className="rounded border border-line2 px-1.5 font-sans text-xs">{children}</kbd>;
  return <dialog ref={ref} onClose={close} aria-label="Keyboard shortcuts" className="rounded-[12px] border bg-surface p-5 text-ink shadow-pop" style={{ width: "min(32rem, calc(100vw - 2rem))" }}><div className="mb-3 flex justify-between"><h2 className="text-lg">Keyboard shortcuts</h2><button className="btn btn-sm" autoFocus onClick={() => ref.current?.close()}>Close</button></div><ul className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2"><li className="flex justify-between">Search <span><K>Ctrl K</K> or <K>/</K></span></li><li className="flex justify-between">This list <K>?</K></li>{NAV.flatMap((g) => g.items).filter((i) => i.key).map((i) => <li key={i.href} className="flex justify-between">{i.label}<span><K>g</K> then <K>{i.key!}</K></span></li>)}</ul></dialog>;
}
