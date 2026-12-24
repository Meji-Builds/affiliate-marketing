"use client";
import { start } from "@/server/actions/automation"; import { Form } from "./client";
export const RunForm = ({ id }: { id: string }) => <Form action={(f) => start(id, String(f.get("input") ?? ""))} submit="Run now"><label className="block"><span className="mb-1 block font-medium">Input (JSON)</span><textarea className="field font-mono" name="input" rows={4} defaultValue="{}" /><span className="mt-1 block text-xs text-ink2">Steps read it as {"{{input.name}}"}. Leave it empty if the workflow needs none.</span></label></Form>;
