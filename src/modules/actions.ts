import type { Tx } from "@/core/db";
import { PolicyError, UserError } from "@/core/errors";
import { ACTIONS, decide, requestApproval, type Action } from "@/core/policy";
import { audit, emit } from "@/core/platform";
import { enqueue } from "@/core/queue";
import { approveContent } from "./content";
import { schedulePost } from "./distribution";
import { createSite, deploy } from "./sites";

/** The consequential operations automation can request, each with one implementation used by every caller. */
export async function perform(tx: Tx, ws: string, actor: string, action: Action, p: any): Promise<object> {
  switch (action) {
    case "content.publish": {
      // An approval covers the revision the person saw, not whatever the text has become since.
      if (p.revision != null) { const [c] = await tx`select revision from contents where id = ${p.contentId}`; if (c?.revision !== p.revision) throw new UserError("This content changed after approval was requested. Reject this request and review the new version."); }
      const r = await approveContent(tx, ws, actor, p.contentId);
      if (r.live && p.deploy !== false) await deploy(tx, ws, actor, r.siteId, "Content published");
      return r;
    }
    case "site.deploy": { const r = await deploy(tx, ws, actor, p.siteId, p.note ?? ""); return { releaseId: r.id, number: r.number }; }
    case "site.create": return { siteId: await createSite(tx, ws, actor, p) };
    case "social.post": case "newsletter.send": await schedulePost(tx, ws, actor, p.postId, p.at ? new Date(p.at) : null); return { postId: p.postId };
    default: throw new UserError(`${action} cannot be run directly`);
  }
}
export type Outcome = { state: "done"; result: object } | { state: "approval"; approvalId?: string; reason: string };

/** Single gate for automation: performs, queues for approval, or refuses, according to policy. */
export async function attempt(tx: Tx, ws: string, actor: string, action: Action, title: string, payload: object, dedupe?: string): Promise<Outcome> {
  const d = await decide(tx, ws, action);
  if (d.verdict === "deny") throw new PolicyError(d.reason);
  if (d.verdict === "allow") return { state: "done", result: await perform(tx, ws, actor, action, payload) };
  return { state: "approval", reason: d.reason, approvalId: await requestApproval(tx, ws, { action, title, risk: ACTIONS[action].risk, reason: d.reason, payload, by: actor, dedupe: dedupe ?? `${action}:${JSON.stringify(payload)}`.slice(0, 500) }) };
}
export async function decideApproval(tx: Tx, ws: string, actor: string, id: string, approve: boolean) {
  const [a] = await tx`update approvals set status = ${approve ? "approved" : "rejected"}, decided_by = ${actor}, decided_at = now() where id = ${id} and status = 'pending' returning *`;
  if (!a) throw new UserError("This was already decided.");
  await audit(tx, ws, actor, approve ? "approval.approve" : "approval.reject", id, { action: a.action, title: a.title });
  if (a.run_id) await enqueue(tx, ws, "workflow.resume", { runId: a.run_id, nodeId: a.node_id, approved: approve, by: actor }, { dedupe: `approval:${id}`, priority: 80 });
  else if (approve) await perform(tx, ws, actor, a.action, a.payload);
  await emit(tx, ws, "approval.decided", { approvalId: id, approved: approve });
}
