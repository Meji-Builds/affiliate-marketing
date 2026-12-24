import { env } from "@/core/env"; import { openapi } from "@/server/api";
export const dynamic = "force-dynamic";
export const GET = () => Response.json(openapi(env.appUrl));
