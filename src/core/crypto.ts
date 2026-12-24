import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { env } from "./env";

const N = 32768, R = 8, P = 1;
const derive = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scrypt(pw.normalize("NFKC"), salt, 32, { N, r: R, p: P, maxmem: 128 * N * R * 2 }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await derive(pw, salt)).toString("base64")}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const [, salt, hash] = stored.split("$");
  return safeEqual(await derive(pw, Buffer.from(salt, "base64")), Buffer.from(hash, "base64"));
}
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
export const hmac = (algo: "sha256" | "sha512", key: string, body: string) => createHmac(algo, key).update(body).digest("hex");
export function safeEqual(a: Buffer | string, b: Buffer | string) {
  const x = Buffer.from(a as string), y = Buffer.from(b as string);
  return x.length === y.length && timingSafeEqual(x, y);
}

function key() {
  const k = Buffer.from(env.required("ENCRYPTION_KEY"), "base64");
  if (k.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return k;
}
/** AES-256-GCM. `context` is authenticated, so ciphertext copied to another tenant's row will not decrypt. */
export function encrypt(plain: string, context: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
}
export function decrypt(value: string, context: string) {
  const raw = Buffer.from(value.slice(3), "base64");
  const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}
