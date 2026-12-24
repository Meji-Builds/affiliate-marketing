import { askReset } from "@/server/actions/auth"; import { Field } from "@/ui/kit"; import { Form } from "@/ui/client";
export const metadata = { title: "Reset your password" };
export default function P() { return <><h1 className="mb-1 text-2xl">Reset your password</h1><p className="mb-6 text-ink2">We will email you a link that works for one hour.</p><Form action={askReset} submit="Send the link"><Field label="Email"><input className="field" name="email" type="email" required autoComplete="email" /></Field></Form></>; }
