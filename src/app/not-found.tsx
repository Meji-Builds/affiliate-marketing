import Link from "next/link";
export default function NotFound() { return <main className="mx-auto max-w-md px-5 py-24"><h1 className="text-2xl">This page does not exist</h1><p className="mt-2 mb-6 text-ink2">It may have been removed, or it may belong to another workspace.</p><Link className="btn" href="/app">Go to your workspace</Link></main>; }
