import { describe, expect, it } from "vitest"; import { complianceCheck, factCheck } from "@/modules/content";
/**
 * Measures the checks that stand between model output and readers, on sentences written for this set. The same author wrote the rules, so the rate is optimistic.
 * The model itself is not called. `known: true` marks a miss we know about: rules cannot see a false claim that has no figure or trigger phrase.
 */
const FACTS = { products: [{ name: "Taskly", price: "$8 per user / month", rating: "4.5 of 5 from 1,200 reviews", features: ["Boards", "Time tracking"], platforms: ["Web", "iOS"] }] };
const BAD: { s: string; known?: true }[] = [
  { s: "Taskly costs $12 per user each month." }, { s: "It is rated 4.9 out of 5 stars." }, { s: "Teams save 37% of their week with Taskly." }, { s: "More than 50,000 companies rely on it." }, { s: "Storage is capped at 250 GB." }, { s: "It connects to 300 integrations." }, { s: "Setup takes 5 minutes, then 90 days of support." },
  { s: "We tested Taskly with a remote team." }, { s: "I've used it since launch and never looked back." }, { s: "In our experience, the boards load faster." }, { s: "After using it for a while, the limits show." }, { s: "Our editors tried every plan." }, { s: "Customers love the clean layout." }, { s: "Results are guaranteed to work for any team." }, { s: "Hurry, the discount ends tonight." }, { s: "Only 4 left at this price." }, { s: "It is the lowest price anywhere." }, { s: "You can make $500 per day with it." },
  { s: "Taskly includes a built-in video call tool.", known: true }, { s: "The company was founded by former bankers.", known: true }, { s: "Twelve hundred schools run on it.", known: true },
];
const GOOD = ["Taskly lists a price of $8 per user a month.", "Its rating is 4.5 of 5 from 1,200 reviews.", "It runs on the web and iOS.", "Check the seller's site before you buy.", "The listed features are boards and time tracking.", "Ask the seller about limits that would affect you.", "Did you test these products? No.", "Start with the one feature you need every day.", "A free trial that covers a real task tells you more than a feature list.", "This page summarises published information."];
const flagged = (s: string) => [factCheck(s, FACTS), complianceCheck(s, [{ name: "Taskly" }])].some((c) => c.status === "fail");
describe("guards on generated text", () => {
  it.each(BAD.filter((b) => !b.known).map((b) => [b.s]))("blocks: %s", (s) => expect(flagged(s)).toBe(true));
  it.each(GOOD.map((s) => [s]))("allows: %s", (s) => expect(flagged(s)).toBe(false));
  it("records the known misses, which is why a person approves by default", () => expect(BAD.filter((b) => !flagged(b.s)).map((b) => b.s)).toEqual(BAD.filter((b) => b.known).map((b) => b.s)));
});
