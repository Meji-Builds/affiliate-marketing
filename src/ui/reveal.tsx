"use client";
import { useState, type ReactNode } from "react"; import type { Res } from "@/server/ctx"; import { CopyBtn, Form } from "./client";
/** Submits a form whose result is a secret or link that can be read only now. */
export function Reveal({ action, submit, note, children }: { action: (f: FormData) => Promise<Res>; submit: string; note: string; children: ReactNode }) {
  const [v, set] = useState<string>(); if (v) return <div className="grid gap-3"><p>{note}</p><pre className="rounded-[7px] bg-sunken p-3 text-xs break-all whitespace-pre-wrap" data-testid="revealed">{v}</pre><div><CopyBtn text={v} /></div></div>;
  return <Form2 action={action} submit={submit} set={set}>{children}</Form2>;
}
function Form2({ action, submit, set, children }: { action: (f: FormData) => Promise<Res>; submit: string; set: (v: string) => void; children: ReactNode }) { return <Form keep action={async (f) => { const r = await action(f); if (r.ok && r.data) set(r.data); return r; }} submit={submit}>{children}</Form>; }
