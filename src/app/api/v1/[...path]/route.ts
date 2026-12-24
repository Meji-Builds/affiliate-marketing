import { handle } from "@/server/api";
type P = { params: Promise<{ path: string[] }> };
export const GET = async (r: Request, { params }: P) => handle(r, (await params).path);
export const POST = GET; export const PUT = GET; export const PATCH = GET; export const DELETE = GET;
