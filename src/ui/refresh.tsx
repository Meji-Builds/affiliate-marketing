"use client";
import { useRouter } from "next/navigation"; import { useEffect } from "react";
/** Re-reads server data while background work is running. Pauses in hidden tabs. */
export function Refresh({ every = 2000 }: { every?: number }) { const r = useRouter(); useEffect(() => { const t = setInterval(() => { if (!document.hidden) r.refresh(); }, every); return () => clearInterval(t); }, [r, every]); return null; }
