import { subscription } from "@/server/actions/auth"; import { Act } from "@/ui/client";
export const metadata = { title: "Confirm your subscription", robots: { index: false } };
/** Opening the link changes nothing, because mail scanners open links too. */
export default async function P({ searchParams }: { searchParams: Promise<{ token?: string }> }) { const { token = "" } = await searchParams; return <><h1 className="mb-1 text-2xl">Confirm your subscription</h1><p className="mb-6 text-ink2">Click the button to start receiving these emails.</p><Act className="btn btn-primary" action={subscription.bind(null, token, "active")}>Yes, subscribe me</Act></>; }
