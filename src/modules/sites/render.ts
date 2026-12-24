import { Marked } from "marked";
import { day, httpUrl, money } from "../util";
import { SITE_CSS, SITE_JS } from "./assets";

/** Everything a release needs, frozen at build time so any release can be reproduced or rolled back to. */
export type SiteProduct = {
  id: string; slug: string; name: string; category: string; description: string; price_cents: number | null; currency: string; price_period: string; price_per_seat: boolean;
  free_plan: boolean; max_seats: number | null; features: string[]; strengths: string[]; limitations: string[]; platforms: string[]; rating: number | null; rating_count: number | null; rating_source: string | null;
  image_url: string | null; verified_at: string | null; available: boolean; network: string; redirect: boolean; affiliate_url: string; subid_param: string | null; link_code: string;
};
export type SiteContent = { id: string; kind: string; title: string; slug: string; language: string; body_md: string; meta_title: string; meta_description: string; product_ids: string[]; published_at: string; updated_at: string; sources: { title: string; url?: string | null; retrieved_at?: string | null }[] };
export type HomeBlock = { type: "hero" | "featured" | "latest" | "categories" | "quiz" | "newsletter" | "text"; title?: string; text?: string };
export type Snapshot = {
  site: { id: string; name: string; slug: string; tagline: string; template: "editorial" | "directory" | "compact"; language: string; publisher: string; contact_email: string | null; accent: string; home: HomeBlock[]; robots_extra: string; hide_badge: boolean; domain: string | null; image_ids: Record<string, string> };
  products: SiteProduct[]; contents: SiteContent[];
  experiment: { id: string; control: string; variant: string } | null;
  built_at: string;
};
export type Files = Map<string, { type: string; body: string }>;
export const DEFAULT_HOME: HomeBlock[] = [{ type: "hero" }, { type: "featured", title: "Compare the options" }, { type: "latest", title: "Guides and comparisons" }, { type: "quiz", title: "Not sure what fits?", text: "Answer three questions and see which options match." }, { type: "newsletter", title: "Get updates by email", text: "New comparisons and price changes. Unsubscribe at any time." }];

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const B = "%%BASE%%", O = "%%ORIGIN%%", APP = "%%APP%%";
const KIND: Record<string, string> = { comparison: "Comparison", guide: "Buying guide", review: "Overview", alternatives: "Alternatives", article: "Article", tutorial: "Tutorial", deals: "Deals", faq: "Questions" };
const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...o }).replace(/</g, "\\u003c")}</script>`;
/** Amazon's terms only allow prices served live by its own API, so stored prices are not shown for it. */
const showsPrice = (p: SiteProduct) => p.price_cents != null && !/amazon/i.test(p.network);
export const priceText = (p: SiteProduct) => !showsPrice(p) ? "See current price" : p.price_cents === 0 ? "Free" : `${money(p.price_cents, p.currency)}${p.price_per_seat ? " per user" : ""}${{ once: " once", month: " / month", year: " / year" }[p.price_period]}`;

/** Black or white text, whichever reads better on a background color. */
export function inkOn(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }), l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? "#fff" : "#000";
}
export function buildSite(s: Snapshot): Files {
  const files: Files = new Map(), site = s.site, byId = new Map(s.products.map((p) => [p.id, p])), avail = s.products.filter((p) => p.available);
  const contents = [...s.contents].sort((a, b) => b.published_at.localeCompare(a.published_at));
  const cats = [...new Set(s.products.map((p) => p.category))].map((name) => ({ name, slug: catSlug(name), items: s.products.filter((p) => p.category === name) }));
  const cta = (p: SiteProduct, content?: string, placement = "card") => {
    if (!p.available) return `<span class="btn off">Currently unavailable</span>`;
    const label = s.experiment?.control ?? "Visit site";
    const href = p.redirect ? `${APP}/go/${p.link_code}${content ? `?c=${content}` : ""}` : p.affiliate_url;
    return `<a class="btn" href="${esc(href)}" rel="sponsored nofollow noopener" target="_blank" data-link="${esc(p.link_code)}" data-mode="${p.redirect ? "redirect" : "direct"}"${p.redirect || !p.subid_param ? "" : ` data-sub="${esc(p.subid_param)}"`}${content ? ` data-content="${content}"` : ""} data-placement="${placement}"><span class="cta">${esc(label)}</span><span class="sr"> for ${esc(p.name)} (opens in a new tab)</span></a>`;
  };
  const disclosure = `<p class="disclosure">Some links are affiliate links. If you buy through them, ${esc(site.publisher || site.name)} may earn a commission at no extra cost to you. <a href="${B}/disclosure/">How this works</a></p>`;
  const table = (ps: SiteProduct[], content?: string) => ps.length ? `<div class="tw" tabindex="0" role="region" aria-label="Comparison table"><table><thead><tr><th scope="col">Product</th><th scope="col">Price</th><th scope="col">Free plan</th><th scope="col">Key features</th><th scope="col">Main limitation</th><th scope="col"><span class="sr">Link</span></th></tr></thead><tbody>${ps.map((p) => `<tr><th scope="row"><a href="${B}/products/${p.slug}/">${esc(p.name)}</a></th><td>${esc(priceText(p))}</td><td>${p.free_plan ? "Yes" : "No"}</td><td>${esc(p.features.slice(0, 4).join(", ") || "Not listed")}</td><td>${esc(p.limitations[0] ?? "None recorded")}</td><td>${cta(p, content, "table")}</td></tr>`).join("")}</tbody></table></div><p class="asof">${asOf(ps)}</p>` : "";
  const card = (p: SiteProduct, content?: string) => `<article class="card" data-name="${esc(p.name.toLowerCase())}" data-cat="${esc(p.category)}" data-free="${p.free_plan ? 1 : 0}" data-price="${showsPrice(p) ? p.price_cents : ""}">${p.image_url && httpUrl(p.image_url)?.startsWith("https") ? `<img src="${esc(p.image_url)}" alt="" loading="lazy" width="48" height="48">` : `<span class="mono" aria-hidden="true">${esc(p.name[0])}</span>`}<h3><a href="${B}/products/${p.slug}/">${esc(p.name)}</a></h3><p>${esc(p.description || p.features.slice(0, 3).join(", "))}</p><p class="price">${esc(priceText(p))}${p.free_plan ? ` <span class="tag">Free plan</span>` : ""}</p>${cta(p, content)}</article>`;
  const cards = (ps: SiteProduct[], content?: string) => `<div class="cards">${ps.map((p) => card(p, content)).join("")}</div>`;
  const postCard = (c: SiteContent) => `<li><a href="${B}/${c.slug}/"><span class="kind">${KIND[c.kind] ?? "Article"}</span><strong>${esc(c.title)}</strong><span>${esc(c.meta_description)}</span></a></li>`;
  const posts = (cs: SiteContent[]) => `<ul class="posts">${cs.map(postCard).join("")}</ul>`;
  const newsletter = (title = "Get updates by email", text = "") => `<section class="band"><h2>${esc(title)}</h2><p>${esc(text)}</p><form class="news" action="${APP}/api/public/subscribe" method="post" data-news><input type="hidden" name="site" value="${site.id}"><label for="nl">Email address</label><div class="row"><input id="nl" name="email" type="email" required autocomplete="email"><button class="btn">Subscribe</button></div><label class="chk"><input type="checkbox" name="consent" value="yes" required> Send me emails from ${esc(site.name)}. See the <a href="${B}/privacy/">privacy policy</a>.</label><p role="status" class="msg"></p></form></section>`;

  const page = (path: string, o: { title: string; desc?: string; h1?: string; body: string; ld?: object[]; noindex?: boolean; wide?: boolean; crumbs?: [string, string][]; affiliate?: boolean; content?: SiteContent; lang?: string }) => {
    const crumbs = o.crumbs ? [["Home", "/"] as [string, string], ...o.crumbs] : null;
    const bc = crumbs ? `<nav class="crumbs" aria-label="Breadcrumb"><ol>${crumbs.map(([n, h], i) => `<li>${i === crumbs.length - 1 ? `<span aria-current="page">${esc(n)}</span>` : `<a href="${B}${h}">${esc(n)}</a>`}</li>`).join("")}</ol></nav>` : "";
    const lds = [...(o.ld ?? []), ...(crumbs ? [{ "@type": "BreadcrumbList", itemListElement: crumbs.map(([n, h], i) => ({ "@type": "ListItem", position: i + 1, name: n, item: `${O}${h}` })) }] : [])];
    const title = o.title.includes(site.name) || o.title.length + site.name.length > 57 ? o.title : `${o.title} | ${site.name}`;
    const alts = o.content ? contents.filter((c) => c.id !== o.content!.id && c.slug.replace(/-[a-z]{2}$/, "") === o.content!.slug.replace(/-[a-z]{2}$/, "") && c.language !== o.content!.language) : [];
    files.set(path, { type: "text/html; charset=utf-8", body: `<!doctype html>
<html lang="${esc(o.lang ?? site.language)}" class="t-${site.template}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${o.desc ? `\n<meta name="description" content="${esc(o.desc)}">` : ""}
${o.noindex ? `<meta name="robots" content="noindex,follow">` : `<link rel="canonical" href="${O}${path}">`}
<meta property="og:title" content="${esc(o.title)}"><meta property="og:type" content="${o.content ? "article" : "website"}"><meta property="og:url" content="${O}${path}">${o.desc ? `<meta property="og:description" content="${esc(o.desc)}">` : ""}
${alts.map((c) => `<link rel="alternate" hreflang="${c.language}" href="${O}/${c.slug}/">`).join("")}<link rel="stylesheet" href="${B}/style.css">${lds.map(ld).join("")}</head>
<body data-app="${APP}" data-site="${site.id}"${o.content ? ` data-content="${o.content.id}"` : ""}${s.experiment ? ` data-exp="${s.experiment.id}" data-variant-label="${esc(s.experiment.variant)}"` : ""}>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap"><a class="logo" href="${B}/">${esc(site.name)}</a><nav aria-label="Main"><a href="${B}/guides/">Guides</a><a href="${B}/products/">Products</a><a href="${B}/quiz/">Find a match</a><a href="${B}/search/">Search</a></nav></div></header>
<main id="main" class="wrap${o.wide ? " wide" : ""}">${bc}${o.h1 ? `<h1>${esc(o.h1)}</h1>` : ""}${o.affiliate ? disclosure : ""}${o.body}</main>
<footer class="foot"><div class="wrap"><p>&copy; ${s.built_at.slice(0, 4)} ${esc(site.publisher || site.name)}</p><nav aria-label="Footer"><a href="${B}/about/">About</a><a href="${B}/disclosure/">Affiliate disclosure</a><a href="${B}/privacy/">Privacy</a><a href="${B}/terms/">Terms</a><a href="${B}/contact/">Contact</a></nav>${site.hide_badge ? "" : `<p class="badge">Built with AffiliateOS</p>`}</div></footer>
<script src="${B}/site.js" defer></script></body></html>` });
  };

  // Home
  const home = (site.home.length ? site.home : DEFAULT_HOME).map((b) => {
    const h = b.title ? `<h2>${esc(b.title)}</h2>` : "";
    switch (b.type) {
      case "hero": return `<section class="hero"><h1>${esc(b.title || site.name)}</h1><p>${esc(b.text || site.tagline)}</p><p class="acts"><a class="btn" href="${B}/products/">Browse products</a><a class="alt" href="${B}/quiz/">Find a match</a></p></section>`;
      case "featured": return `<section>${h}${disclosure}${site.template === "directory" ? cards(avail.slice(0, 9)) : table(avail.slice(0, 5))}</section>`;
      case "latest": return contents.length ? `<section>${h}${posts(contents.slice(0, 8))}</section>` : "";
      case "categories": return `<section>${h}<ul class="chips">${cats.map((c) => `<li><a href="${B}/category/${c.slug}/">${esc(c.name)} (${c.items.length})</a></li>`).join("")}</ul></section>`;
      case "quiz": return `<section class="band">${h}<p>${esc(b.text)}</p><a class="btn" href="${B}/quiz/">Start</a></section>`;
      case "newsletter": return newsletter(b.title, b.text);
      case "text": return `<section class="prose">${h}${markdown(b.text ?? "", s, table, cta)}</section>`;
    }
  }).join("");
  page("/", { title: site.name, desc: clip(site.tagline || `${site.name}: product comparisons and buying guides.`), body: (home.includes("<h1") ? "" : `<h1>${esc(site.name)}</h1>`) + home, wide: true, ld: [{ "@type": "WebSite", name: site.name, url: `${O}/` }] });

  // Content
  for (const c of contents) {
    const ps = c.product_ids.map((id) => byId.get(id)).filter((p): p is SiteProduct => !!p);
    const faqs = faqPairs(c.body_md), related = contents.filter((x) => x.id !== c.id && x.language === c.language).sort((a, b) => overlap(b, c) - overlap(a, c)).slice(0, 3);
    page(`/${c.slug}/`, {
      title: c.meta_title || c.title, desc: c.meta_description, h1: c.title, content: c, lang: c.language, affiliate: ps.length > 0, crumbs: [["Guides", "/guides/"], [c.title, `/${c.slug}/`]],
      body: `<p class="meta">${KIND[c.kind] ?? "Article"} &middot; Updated <time datetime="${day(c.updated_at)}">${day(c.updated_at)}</time></p><div class="prose">${markdown(c.body_md, s, table, cta, ps, c.id)}</div>${c.sources.length ? `<section class="sources"><h2>Sources</h2><ol>${c.sources.map((x) => `<li>${x.url && httpUrl(x.url) ? `<a href="${esc(x.url)}" rel="nofollow noopener">${esc(x.title)}</a>` : esc(x.title)}${x.retrieved_at ? `, checked ${day(x.retrieved_at)}` : ""}</li>`).join("")}</ol></section>` : ""}${related.length ? `<section><h2>Related</h2>${posts(related)}</section>` : ""}`,
      ld: [{ "@type": "Article", headline: c.title.slice(0, 110), datePublished: c.published_at, dateModified: c.updated_at, author: { "@type": "Organization", name: site.publisher || site.name }, mainEntityOfPage: `${O}/${c.slug}/` },
        ...(faqs.length >= 2 ? [{ "@type": "FAQPage", mainEntity: faqs.map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: q.a } })) }] : [])],
    });
  }
  page("/guides/", { title: "Guides and comparisons", desc: `All guides and comparisons from ${site.name}.`, h1: "Guides and comparisons", crumbs: [["Guides", "/guides/"]], body: contents.length ? posts(contents) : `<p>No guides are published yet. <a href="${B}/products/">Browse the products</a> instead.</p>` });

  // Products
  page("/products/", { title: "All products", desc: `Compare ${s.products.length} products by price, features and limitations.`, h1: "All products", wide: true, affiliate: true, crumbs: [["Products", "/products/"]],
    body: `<ul class="chips">${cats.map((c) => `<li><a href="${B}/category/${c.slug}/">${esc(c.name)} (${c.items.length})</a></li>`).join("")}</ul>` + `<form class="filters" data-filters><div><label for="fq">Name</label><input id="fq" name="q" type="search"></div><div><label for="fc">Category</label><select id="fc" name="cat"><option value="">All</option>${cats.map((c) => `<option>${esc(c.name)}</option>`).join("")}</select></div><label class="chk"><input type="checkbox" name="free"> Has a free plan</label><p role="status" data-count></p></form>${cards(s.products)}`,
    ld: [{ "@type": "ItemList", itemListElement: s.products.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${O}/products/${p.slug}/`, name: p.name })) }] });
  for (const p of s.products) {
    const inside = contents.filter((c) => c.product_ids.includes(p.id));
    const li = (t: string, a: string[]) => (a.length ? `<div><h2>${t}</h2><ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "");
    page(`/products/${p.slug}/`, { title: `${p.name}: price, features and limits`, desc: clip(p.description || `${p.name} features, pricing and limitations at a glance.`), h1: p.name, affiliate: true, crumbs: [["Products", "/products/"], [p.name, `/products/${p.slug}/`]],
      body: `<p class="lead">${esc(p.description)}</p><dl class="facts"><div><dt>Price</dt><dd>${esc(priceText(p))}</dd></div><div><dt>Free plan</dt><dd>${p.free_plan ? "Yes" : "No"}</dd></div>${p.platforms.length ? `<div><dt>Platforms</dt><dd>${esc(p.platforms.join(", "))}</dd></div>` : ""}${p.max_seats ? `<div><dt>User limit</dt><dd>${p.max_seats}</dd></div>` : ""}${p.rating != null ? `<div><dt>Rating</dt><dd>${p.rating} of 5${p.rating_count ? ` from ${p.rating_count.toLocaleString("en-US")} reviews` : ""}, per ${esc(p.rating_source)}</dd></div>` : ""}</dl><p>${cta(p, undefined, "product")}</p><div class="cols">${li("Features", p.features)}${li("Strengths", p.strengths)}${li("Limitations", p.limitations)}</div><p class="asof">${asOf([p])} This page summarises published product information. It is not a hands-on review.</p>${inside.length ? `<section><h2>Featured in</h2>${posts(inside)}</section>` : ""}` });
  }
  for (const c of cats) page(`/category/${c.slug}/`, { title: c.name, desc: `Compare ${c.items.length} ${c.name.toLowerCase()} options.`, h1: c.name, wide: true, affiliate: true, crumbs: [["Products", "/products/"], [c.name, `/category/${c.slug}/`]], body: table(c.items.filter((p) => p.available)) + cards(c.items) });

  // Interactive tools. The data is published with the release, so they work without any server call.
  const feats = Object.entries(avail.flatMap((p) => p.features).reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {})).filter(([, n]) => n < avail.length || avail.length < 3).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([x]) => x);
  page("/quiz/", { title: "Find a match", desc: "Answer three questions to see which products fit your needs.", h1: "Find a match", affiliate: true, crumbs: [["Find a match", "/quiz/"]],
    body: `<p>Results are ranked by how well a product meets your answers. Commission is never a factor.</p><form class="quiz" data-quiz><fieldset><legend>What is your monthly budget per user?</legend>${[["0", "Free only"], ["1000", "Up to $10"], ["3000", "Up to $30"], ["", "No limit"]].map(([v, l], i) => `<label><input type="radio" name="budget" value="${v}"${i === 3 ? " checked" : ""}> ${l}</label>`).join("")}</fieldset><fieldset><legend>How many people will use it?</legend><label for="qs" class="sr">Number of people</label><input id="qs" type="number" name="seats" min="1" max="100000" value="1"></fieldset><fieldset><legend>Which features do you need?</legend>${feats.map((x) => `<label><input type="checkbox" name="feature" value="${esc(x)}"> ${esc(x)}</label>`).join("") || "<p>No feature data yet.</p>"}</fieldset><button class="btn">Show matches</button></form><div data-results aria-live="polite"></div><div hidden data-cards>${cards(avail)}</div>` });
  page("/search/", { title: "Search", h1: "Search", noindex: true, crumbs: [["Search", "/search/"]], body: `<form data-search role="search"><label for="sq">Search guides and products</label><input id="sq" type="search" name="q" autocomplete="off"></form><div data-results aria-live="polite"></div>` });
  files.set("/data.json", { type: "application/json", body: JSON.stringify({
    products: avail.map((p) => ({ slug: p.slug, name: p.name, price: showsPrice(p) ? p.price_cents : null, currency: p.currency, period: p.price_period, seat: p.price_per_seat, free: p.free_plan, max: p.max_seats, features: p.features })),
    pages: [...contents.map((c) => ({ t: c.title, d: c.meta_description, u: `/${c.slug}/` })), ...s.products.map((p) => ({ t: p.name, d: p.description, u: `/products/${p.slug}/` }))],
  }) });

  // Policy pages: starting points that describe what this software actually does.
  const pub = esc(site.publisher || site.name), contact = site.contact_email ? `<a href="mailto:${esc(site.contact_email)}">${esc(site.contact_email)}</a>` : "the publisher";
  const legal = (path: string, t: string, body: string, noindex = false) => page(path, { title: t, desc: `${t} for ${site.name}.`, h1: t, crumbs: [[t, path]], body: `<div class="prose">${body}</div>`, noindex });
  legal("/about/", "About", `<p>${esc(site.tagline)}</p><h2>How we compare products</h2><p>Comparisons use published product information: price, features, platforms and stated limits. Each guide lists its sources and the date they were checked. We do not claim to have tested a product unless a page says so.</p><p>${site.name === site.publisher || !site.publisher ? "" : `${esc(site.name)} is published by ${pub}.`} Automated tools help prepare our pages.</p>`);
  legal("/disclosure/", "Affiliate disclosure", `<p>${esc(site.name)} takes part in affiliate programs. When you follow a marked link and buy something, ${pub} may earn a commission from the seller. You pay the same price.</p><p>Commission does not decide which products appear in the match tool or in what order.</p>${s.products.some((p) => /amazon/i.test(p.network)) ? "<p>As an Amazon Associate we earn from qualifying purchases.</p>" : ""}<p>Programs we take part in: ${esc([...new Set(s.products.map((p) => p.network))].join(", ") || "none at present")}.</p>`);
  legal("/privacy/", "Privacy policy", `<h2>What we measure</h2><p>We count page views, affiliate link clicks and page speed. We do not set cookies for this. Your IP address and browser are combined into a one-way code that changes every day, so visits cannot be linked across days. We do not store the IP address.</p><h2>Links to sellers</h2><p>When you follow an affiliate link, the seller or its network may set its own cookies under its own policy.</p><h2>Newsletter</h2><p>If you subscribe, we store your email address and the time you gave consent. You confirm by email first, and every message has an unsubscribe link.</p><h2>Your rights</h2><p>To see or delete your data, contact ${contact}.</p>`);
  legal("/terms/", "Terms of use", `<p>The information here is general and may be out of date. Check the price and terms with the seller before you buy. Product names and trademarks belong to their owners.</p><p>Questions: ${contact}.</p>`);
  legal("/contact/", "Contact", `<p>Write to ${contact}.</p>`);
  page("/404.html", { title: "Page not found", h1: "Page not found", noindex: true, body: `<p>That page does not exist. Go to the <a href="${B}/">home page</a> or <a href="${B}/search/">search</a>.</p>` });

  const urls = [...files].filter(([, f]) => f.type.startsWith("text/html") && !f.body.includes('content="noindex')).map(([p]) => p);
  const mod = new Map(contents.map((c) => [`/${c.slug}/`, c.updated_at]));
  files.set("/sitemap.xml", { type: "application/xml", body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${O}${u}</loc>${mod.has(u) ? `<lastmod>${day(mod.get(u)!)}</lastmod>` : ""}</url>`).join("")}</urlset>` });
  files.set("/robots.txt", { type: "text/plain; charset=utf-8", body: `User-agent: *\nAllow: /\n${site.robots_extra ? site.robots_extra.trim() + "\n" : ""}Sitemap: ${O}/sitemap.xml\n` });
  // Part of the stylesheet, because the content security policy refuses inline styles.
  const accent = /^#[0-9a-f]{6}$/i.test(site.accent) ? site.accent : "#1f5f4a";
  files.set("/style.css", { type: "text/css; charset=utf-8", body: `${SITE_CSS}\n:root{--accent:${accent};--accent-ink:${inkOn(accent)}}` });
  files.set("/site.js", { type: "text/javascript; charset=utf-8", body: SITE_JS });
  return files;
}

export const catSlug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "other";
const clip = (s: string, n = 155) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");
const overlap = (a: SiteContent, b: SiteContent) => a.product_ids.filter((x) => b.product_ids.includes(x)).length;
const asOf = (ps: SiteProduct[]) => { const d = ps.map((p) => p.verified_at).filter(Boolean).sort()[0]; return d ? `Details checked ${day(d)}. Confirm with the seller before buying.` : "Details have not been independently verified. Confirm with the seller before buying."; };
export function faqPairs(md: string) {
  const out: { q: string; a: string }[] = [];
  for (const m of md.matchAll(/^###\s+(.+\?)\s*\n+([^#][\s\S]*?)(?=\n#{1,6}\s|$)/gm)) out.push({ q: m[1].trim(), a: m[2].replace(/\[\[[^\]]*\]\]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim() });
  return out;
}

/** Markdown to HTML. Raw HTML is escaped and only http(s), mailto and site-relative links survive. */
export function markdown(md: string, s: Snapshot, table: (p: SiteProduct[], c?: string) => string, cta: (p: SiteProduct, c?: string, pl?: string) => string, ps: SiteProduct[] = [], content?: string) {
  const inline = new Marked({ gfm: true });
  inline.use({ renderer: {
    html: ({ text }) => esc(text),
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      if (/^\/(?!\/)/.test(href)) return `<a href="${B}${esc(href)}">${text}</a>`;
      if (/^mailto:/i.test(href)) return `<a href="${esc(href)}">${text}</a>`;
      return httpUrl(href) ? `<a href="${esc(httpUrl(href))}" rel="nofollow noopener">${text}</a>` : text;
    },
    image({ href, text }) {
      const id = href.match(/^media:([0-9a-f-]{36})$/)?.[1], hash = id && s.site.image_ids[id];
      return hash ? `<img src="${APP}/media/${hash}" alt="${esc(text)}" loading="lazy">` : "";
    },
    heading({ tokens, depth }) { const d = Math.max(2, depth); return `<h${d}>${this.parser.parseInline(tokens)}</h${d}>`; },
  } });
  const html = inline.parse(md, { async: false }) as string;
  return html.replace(/<p>\[\[table\]\]<\/p>/g, () => table(ps, content))
    .replace(/<p>\[\[cta:([a-z0-9-]+)\]\]<\/p>/g, (_, slug) => { const p = s.products.find((x) => x.slug === slug); return p ? `<p>${cta(p, content, "body")}</p>` : ""; });
}
