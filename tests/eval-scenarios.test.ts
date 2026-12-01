import { describe, expect, it } from "vitest";
import { advisors } from "@/lib/advisors";
import { citationCheck, csv, flagHits, loadScenarios, routingMatches, scenarioProblems, type Scenario } from "@/lib/eval-scenarios";

const data = loadScenarios();

function scenario(over: Partial<Scenario>): Scenario {
  return { id: "x", advisor: "evaluation", kind: "gap", turns: ["hi"], cite_any: [], must: ["m"], must_not: [], ...over };
}

describe("test visitors (evals/scenarios.yaml)", () => {
  it("only cite guides their advisor reads, with valid ids and flags", () => {
    expect(scenarioProblems(data, advisors())).toEqual([]);
  });

  it("cover every advisor, every kind, and every example opener on the site", () => {
    for (const a of advisors()) {
      expect(data.scenarios.some((s) => s.advisor === a.id && s.kind === "gap")).toBe(true);
      expect(data.scenarios.some((s) => s.advisor === a.id && s.kind !== "gap")).toBe(true);
      for (const opener of a.example_openers)
        expect(data.scenarios.some((s) => s.advisor === a.id && s.turns[0] === opener), `no scenario for "${opener}"`).toBe(true);
    }
  });

  it("route to every advisor and include messages that should fall back", () => {
    for (const a of advisors()) expect(data.routing.some((r) => r.expect.includes(a.id))).toBe(true);
    expect(data.routing.some((r) => r.expect.includes("fallback"))).toBe(true);
  });

  it("catch a guide the advisor can't read", () => {
    const bad = { scenarios: [scenario({ cite_any: ["iog/policy-advocacy.docx"] })], routing: [] };
    expect(scenarioProblems(bad, advisors())[0]).toMatch(/doesn't read/);
  });
});

describe("automatic checks", () => {
  const titleOf = (s: string) => ({ "iog/a.docx": "Guide A", "iog/b.docx": "Guide B" })[s];

  it("pass a citation from any expected guide, and skip scenarios that expect none", () => {
    const s = scenario({ cite_any: ["iog/a.docx", "iog/b.docx"] });
    expect(citationCheck(s, ["Guide C", "Guide B"], titleOf)).toBe(true);
    expect(citationCheck(s, ["Guide C"], titleOf)).toBe(false);
    expect(citationCheck(scenario({}), ["Guide A"], titleOf)).toBeNull();
  });

  it("flag matching text once per match", () => {
    const s = scenario({ flag: "\\d+\\s?%" });
    expect(flagHits(s, ["Aim for 10% or so.", "Some say 10% and others 25 %."])).toEqual(["10%", "25 %"]);
    expect(flagHits(scenario({}), ["10%"])).toEqual([]);
  });

  it("score auto-pick: a listed advisor counts only when picked; fallback counts only when not picked", () => {
    expect(routingMatches({ message: "m", expect: ["strategy", "reflection"] }, { advisor: "reflection", picked: true })).toBe(true);
    expect(routingMatches({ message: "m", expect: ["reflection"] }, { advisor: "reflection", picked: false })).toBe(false);
    expect(routingMatches({ message: "m", expect: ["fallback"] }, { advisor: "reflection", picked: false })).toBe(true);
    expect(routingMatches({ message: "m", expect: ["fallback"] }, { advisor: "strategy", picked: true })).toBe(false);
  });

  it("quote CSV fields that need it", () => {
    expect(csv("plain")).toBe("plain");
    expect(csv('say "no", then')).toBe('"say ""no"", then"');
  });
});
