export const NAV: { group: string; items: { href: string; label: string; key?: string }[] }[] = [
  { group: "", items: [{ href: "/app", label: "Overview", key: "o" }, { href: "/app/approvals", label: "Approvals", key: "a" }] },
  { group: "Build", items: [{ href: "/app/opportunities", label: "Opportunities", key: "n" }, { href: "/app/products", label: "Products", key: "p" }, { href: "/app/websites", label: "Websites", key: "w" }, { href: "/app/content", label: "Content", key: "c" }, { href: "/app/media", label: "Media" }] },
  { group: "Grow", items: [{ href: "/app/seo", label: "SEO", key: "s" }, { href: "/app/campaigns", label: "Campaigns", key: "m" }, { href: "/app/links", label: "Links", key: "l" }, { href: "/app/experiments", label: "Experiments", key: "e" }] },
  { group: "Measure", items: [{ href: "/app/revenue", label: "Revenue", key: "r" }, { href: "/app/costs", label: "Costs" }, { href: "/app/reports", label: "Reports" }] },
  { group: "Automate", items: [{ href: "/app/agents", label: "Agents", key: "g" }, { href: "/app/workflows", label: "Workflows", key: "f" }] },
  { group: "Manage", items: [{ href: "/app/integrations", label: "Integrations", key: "i" }, { href: "/app/health", label: "Health", key: "h" }, { href: "/app/billing", label: "Billing" }, { href: "/app/settings", label: "Settings" }, { href: "/app/support", label: "Support" }] },
];
