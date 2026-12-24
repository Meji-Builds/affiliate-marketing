import { system } from "@/core/db";
import { AmbiguousError, PermanentError } from "@/core/errors";
import { request } from "@/core/http";

export type EmailResult = { id: string; test: boolean };
/** Real delivery only when a provider is configured; otherwise the message is held in the visible test outbox. */
export async function sendEmail(m: { from?: string; to: string; subject: string; text: string; headers?: Record<string, string>; workspaceId?: string; idempotencyKey?: string; apiKey?: string }): Promise<EmailResult> {
  const key = m.apiKey ?? process.env.RESEND_API_KEY, from = m.from ?? process.env.EMAIL_FROM;
  if (!key || !from) {
    const [r] = await system()`insert into outbox_messages (workspace_id, channel, recipient, subject, body) values (${m.workspaceId ?? null}, 'email', ${m.to}, ${m.subject}, ${m.text}) returning id`;
    return { id: r.id, test: true };
  }
  let res;
  try {
    res = await request("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(m.idempotencyKey ? { "idempotency-key": m.idempotencyKey } : {}) },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, headers: m.headers }),
    });
  } catch (e) {
    throw new AmbiguousError(`Email provider did not answer: ${(e as Error).message}`);
  }
  if (res.status === 429) throw new Error("Email provider rate limit");
  if (res.status >= 500) throw new AmbiguousError(`Email provider error ${res.status}`);
  if (res.status >= 400) throw new PermanentError(`Email rejected (${res.status}): ${res.text.slice(0, 300)}`);
  return { id: JSON.parse(res.text).id, test: false };
}
/** Account mail. A failure is logged, not thrown: sign-up must not fail because mail is down. */
export async function sendPlatformEmail(to: string, subject: string, text: string, workspaceId?: string) {
  try { return await sendEmail({ to, subject, text, workspaceId }); }
  catch (e) { console.error(JSON.stringify({ level: "error", msg: "platform email failed", subject, error: (e as Error).message })); return null; }
}
