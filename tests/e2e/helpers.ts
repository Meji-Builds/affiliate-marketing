import { expect, type Page } from "@playwright/test";
export const user = { name: "Ada Example", email: `ada-${Date.now()}@example.test`, password: "correct horse battery" };
export const button = (p: Page, name: string | RegExp) => p.getByRole("button", { name, exact: typeof name === "string" });
export async function signUp(p: Page, u = user, ws = "Example Media") {
  await p.goto("/register"); await p.getByLabel("Your name").fill(u.name); await p.getByLabel("Email").fill(u.email); await p.getByLabel("Password").fill(u.password); await p.getByLabel("Workspace name").fill(ws);
  await button(p, "Create account").click(); await expect(p).toHaveURL(/\/app$/); await expect(p.getByRole("heading", { name: "Overview" })).toBeVisible();
}
export const signIn = async (p: Page, u = user) => { await p.goto("/login"); await p.getByLabel("Email").fill(u.email); await p.getByLabel("Password").fill(u.password); await button(p, "Sign in").click(); await expect(p).toHaveURL(/\/app$/); };
export const toast = (p: Page, t: string | RegExp) => expect(p.getByRole("status").filter({ hasText: t }).first()).toBeVisible();
export const dialog = (p: Page) => p.getByRole("dialog");
