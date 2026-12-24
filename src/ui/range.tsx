import { lastDays } from "@/modules/analytics"; import { AutoForm } from "./client";
export const RANGES = [7, 28, 90]; export const days = (v?: string) => (RANGES.includes(Number(v)) ? Number(v) : 28);
export const rangeOf = (v?: string) => lastDays(days(v));
export const RangePick = ({ value, extra = {} }: { value: number; extra?: Record<string, string> }) => <AutoForm>{Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}<label><span className="sr-only">Period</span><select className="field" name="days" defaultValue={value}>{RANGES.map((d) => <option key={d} value={d}>Last {d} days</option>)}</select></label></AutoForm>;
