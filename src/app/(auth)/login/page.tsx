import Link from "next/link";
import { signIn } from "@/server/actions/auth";
import { Field } from "@/ui/kit"; import { Form } from "@/ui/client";
export const metadata = { title: "Sign in" };
export default async function P({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next = "/app" } = await searchParams;
  return <><h1 className="mb-6 text-2xl">Sign in</h1>
    <Form action={signIn.bind(null, next)} submit="Sign in"><Field label="Email"><input className="field" name="email" type="email" required autoComplete="email" /></Field><Field label="Password"><input className="field" name="password" type="password" required autoComplete="current-password" /></Field></Form>
    <p className="mt-6 flex justify-between text-ink2"><Link className="lnk" href="/forgot">Forgot your password?</Link><Link className="lnk" href={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link></p></>;
}
