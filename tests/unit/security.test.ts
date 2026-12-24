import { describe, expect, it } from "vitest";
import { decrypt, encrypt, hashPassword, verifyPassword } from "@/core/crypto";
import { isPublicAddress, request } from "@/core/http";
import { compare, fill, fillJson, validate } from "@/modules/workflows/schema";
describe("ssrf", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:7f00:1::", "224.0.0.1", "255.255.255.255"])("blocks %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
  it.each(["http://127.0.0.1/", "http://localhost/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "file:///etc/passwd", "http://u:p@example.com/", "http://8.8.8.8:22/"])("refuses to request %s", async (u) => { await expect(request(u)).rejects.toThrow(/Refusing|refused/); });
});
describe("crypto", () => {
  it("round-trips, and rejects tampering and reuse in another tenant", () => { const c = encrypt("secret", "a"); expect(decrypt(c, "a")).toBe("secret"); expect(() => decrypt(c, "b")).toThrow(); expect(() => decrypt(c.slice(0, -6) + "AAAAA=", "a")).toThrow(); expect(c).not.toContain("secret"); });
  it("hashes passwords with a salt", async () => { const a = await hashPassword("pw"); expect(a).not.toBe(await hashPassword("pw")); expect(await verifyPassword("pw", a)).toBe(true); expect(await verifyPassword("no", a)).toBe(false); });
});
describe("workflow definitions", () => {
  const n = (id: string, type: string, config: object = {}) => ({ id, type, name: id, config, x: 0, y: 0 }), e = (source: string, target: string, handle = "out") => ({ id: `${source}-${target}`, source, target, handle });
  const problems = (d: object) => { const v = validate(d); return v.ok ? [] : v.problems.map((p) => p.message); };
  it("accepts a valid graph", () => expect(problems({ nodes: [n("t", "trigger"), n("a", "notify", { title: "x" })], edges: [e("t", "a")] })).toEqual([]));
  it("rejects loops, bad handles, orphans, missing triggers and bad schedules", () => {
    expect(problems({ nodes: [n("t", "trigger"), n("a", "notify", { title: "x" }), n("b", "notify", { title: "x" })], edges: [e("t", "a"), e("a", "b"), e("b", "a")] })).toContain("The connections form a loop");
    expect(problems({ nodes: [n("t", "trigger"), n("a", "notify", { title: "x" })], edges: [e("t", "a", "nope")] })[0]).toContain('no "nope" output'); expect(problems({ nodes: [n("t", "trigger"), n("a", "notify", { title: "x" })], edges: [] })[0]).toContain("not connected");
    expect(problems({ nodes: [n("a", "notify", { title: "x" })], edges: [] })).toContain("Add exactly one trigger"); expect(problems({ nodes: [n("t", "trigger", { mode: "schedule", cron: "* * * * *" })], edges: [] })[0]).toContain("every 5 minutes"); });
  it("fills templates as data, never as structure or code", () => { const scope = { input: { a: '","admin":"yes', n: 3 } }; expect(fillJson('{"v":"{{input.a}}","n":"{{input.n}}"}', scope)).toEqual({ v: '","admin":"yes', n: 3 }); expect(fill("{{input.constructor.name}}", scope)).toBeUndefined(); expect(fill("x {{input.missing}} y", scope)).toBe("x  y"); });
  it("compares numbers as numbers", () => { expect(compare("10", "gt", "9")).toBe(true); expect(compare("abc", "gt", "9")).toBe(false); expect(compare([], "exists", "")).toBe(false); });
});
