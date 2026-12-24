import { Brand } from "@/ui/brand";
export default function L({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-dvh grid-rows-[auto_1fr] px-5 py-5"><Brand /><main className="mx-auto w-full max-w-sm self-center py-10">{children}</main></div>;
}
