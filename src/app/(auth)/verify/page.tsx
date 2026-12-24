import { doVerify } from "@/server/actions/auth"; import { Act } from "@/ui/client";
export const metadata = { title: "Confirm your email" };
export default async function P({ searchParams }: { searchParams: Promise<{ token?: string }> }) { const { token = "" } = await searchParams; return <><h1 className="mb-1 text-2xl">Confirm your email</h1><p className="mb-6 text-ink2">One click, and you are done.</p><Act className="btn btn-primary" action={doVerify.bind(null, token)}>Confirm my address</Act></>; }
