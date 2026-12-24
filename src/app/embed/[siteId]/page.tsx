import { notFound } from "next/navigation"; import { publicCatalog } from "@/modules/recommend"; import { Finder } from "@/ui/finder"; import { isUuid } from "@/modules/util";
export const metadata = { title: "Product finder", robots: { index: false } };
export default async function P({ params }: { params: Promise<{ siteId: string }> }) { const { siteId } = await params; if (!isUuid(siteId) || !(await publicCatalog(siteId)).length) notFound(); return <main className="p-4"><h1 className="mb-3 text-lg">Find the right option</h1><Finder site={siteId} /></main>; }
