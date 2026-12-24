import { publicCatalog } from "@/modules/recommend"; import { Brand } from "@/ui/brand"; import { Finder } from "@/ui/finder"; import { Empty } from "@/ui/kit";
export const metadata = { title: "Find the right product", description: "Describe what you need in plain language and see which products meet it, with the reasons and the catches." };
export default async function P({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const cat = await publicCatalog(), { q } = await searchParams, cats = [...new Set(cat.map((c) => c.category))].slice(0, 3);
  return <div className="mx-auto max-w-5xl px-5 py-5"><Brand /><main className="py-10"><h1 className="text-3xl">Describe what you need</h1><p className="mt-2 mb-6 max-w-2xl text-ink2">Results are ranked on how well each product meets your requirements. We may earn a commission when you buy through a link, and the commission is never used in the ranking.</p>
    {cat.length ? <Finder initial={q} examples={cats.flatMap((c, i) => [[`${c} for a team of 10 under $100 a month`], [`Free ${c.toLowerCase()} for one person`], [`Affordable ${c.toLowerCase()} for 5 people`]][i])} /> : <Empty title="The marketplace has no products yet">The platform operator chooses which workspace&apos;s catalog appears here.</Empty>}</main></div>;
}
