import Link from "next/link"; import { env } from "@/core/env";
import { signUp } from "@/server/actions/auth";
import { Field } from "@/ui/kit"; import { Form } from "@/ui/client";
export const metadata = { title: "Create an account" };
export default async function P({ searchParams }: { searchParams: Promise<{ next?: string; ref?: string }> }) {
  const { next = "/app", ref = "" } = await searchParams;
  if (env.signupsClosed && !next.startsWith("/invite?")) return <><h1 className="mb-1 text-2xl">Sign-ups are closed</h1><p className="text-ink2">Ask the owner for an invitation, or <Link className="lnk" href="/login">sign in</Link>.</p></>;
  return <><h1 className="mb-1 text-2xl">Create an account</h1><p className="mb-6 text-ink2">Starts on the Free plan. No card needed.</p>
    <Form action={signUp.bind(null, next, ref)} submit="Create account">
      <Field label="Your name"><input className="field" name="name" required maxLength={100} autoComplete="name" /></Field>
      <Field label="Email"><input className="field" name="email" type="email" required autoComplete="email" /></Field>
      <Field label="Password" hint="At least 10 characters"><input className="field" name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
      <Field label="Workspace name" hint="Usually your business. You can change it later."><input className="field" name="workspace" maxLength={80} autoComplete="organization" /></Field>
    </Form><p className="mt-6 text-ink2">Already have an account? <Link className="lnk" href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></p></>;
}
