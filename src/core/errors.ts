/** An error whose message is safe and useful to show to the user. */
export class UserError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "UserError"; }
}
/** A failure that retrying cannot fix. */
export class PermanentError extends Error {
  constructor(message: string) { super(message); this.name = "PermanentError"; }
}
/** Work refused by policy: emergency stop, manual mode, paused agent or exhausted budget. */
export class PolicyError extends PermanentError {
  constructor(message: string) { super(message); this.name = "PolicyError"; }
}
/** An external side effect may or may not have happened. It must never be retried automatically. */
export class AmbiguousError extends PermanentError {
  constructor(message: string) { super(message); this.name = "AmbiguousError"; }
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 1000);
