import { subscription } from "@/server/actions/auth"; import { Act } from "@/ui/client";
export const metadata = { title: "Unsubscribe", robots: { index: false } };
/** Opening the link changes nothing, because mail scanners open links too. */
export default async function P({ searchParams }: { searchParams: Promise<{ token?: string }> }) { const { token = "" } = await searchParams; return <><h1 className="mb-1 text-2xl">Unsubscribe</h1><p className="mb-6 text-ink2">Click the button and no more emails will be sent.</p><Act className="btn btn-primary" action={subscription.bind(null, token, "unsubscribed")}>Unsubscribe</Act></>; }
