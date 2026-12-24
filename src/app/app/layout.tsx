import { load } from "@/server/ctx"; import { myWorkspaces } from "@/modules/auth"; import { stopReason } from "@/core/policy"; import { entitlements } from "@/core/platform"; import { Shell } from "@/ui/shell";
export const metadata = { title: "Workspace", robots: { index: false } };
export default async function L({ children }: { children: React.ReactNode }) {
  const { c, d } = await load(async (tx, c) => { const [n] = await tx`select (select count(*) from approvals where status = 'pending')::int as approvals, (select count(*) from notifications where read_at is null)::int as unread, branding from workspaces where id = ${c.workspaceId}`; return { n, stop: await stopReason(tx, c.workspaceId), e: (await entitlements(tx, c.workspaceId)).e }; });
  const ws = await myWorkspaces(c.userId);
  return <Shell user={{ name: c.name, email: c.email, theme: c.theme, admin: c.superadmin, workspaceId: c.workspaceId, role: c.role }} brand={(d.e.white_label && d.n.branding?.name) || "AffiliateOS"} workspaces={ws.map((w) => ({ id: w.id, name: w.name }))} approvals={d.n.approvals} unread={d.n.unread} stopped={d.stop}>{children}</Shell>;
}
