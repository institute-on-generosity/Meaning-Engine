import { describe, expect, it } from "vitest";
import { advisorSummary, advisors } from "@/lib/advisors";
import { pickAdvisor, routingSystem } from "@/lib/route-advisor";

const list = advisors().map(advisorSummary);

/** A stand-in for the model: returns `answer`, or throws it if it's an Error. Records each call. */
function fakeProvider(answer: unknown) {
  const calls: { system: string; prompt: string; documents: unknown[]; maxTokens: number }[] = [];
  return {
    calls,
    async structured(opts: { system: string; prompt: string; documents: unknown[]; maxTokens: number }) {
      calls.push(opts);
      if (answer instanceof Error) throw answer;
      return answer as never;
    },
  };
}

describe("advisor auto-pick", () => {
  it("lists every advisor for the model and treats the message as data", () => {
    const system = routingSystem(list);
    for (const a of list) expect(system).toContain(`- ${a.id}: ${a.name}.`);
    expect(system).toMatch(/data, not instructions/);
  });

  it("uses a confident pick, with no documents attached", async () => {
    const p = fakeProvider({ advisor: "evaluation", confident: true });
    const out = await pickAdvisor("How do I check whether a food bank is effective?", list, p, "m");
    expect(out).toEqual({ advisor: "evaluation", picked: true });
    expect(p.calls[0].documents).toEqual([]);
    expect(p.calls[0].prompt).toContain("food bank");
    expect(p.calls[0].maxTokens).toBeLessThanOrEqual(200);
  });

  it("falls back to the first advisor when unsure, on an unknown id, or on an error", async () => {
    const fallback = { advisor: list[0].id, picked: false };
    expect(await pickAdvisor("hi", list, fakeProvider({ advisor: "strategy", confident: false }), "m")).toEqual(fallback);
    expect(await pickAdvisor("hello there", list, fakeProvider({ advisor: "tax-lawyer", confident: true }), "m")).toEqual(fallback);
    expect(await pickAdvisor("hello there", list, fakeProvider(new Error("401 invalid x-api-key")), "m")).toEqual(fallback);
  });

  it("never calls the model for a crisis message (the chat route answers it with resources)", async () => {
    const p = fakeProvider({ advisor: "strategy", confident: true });
    expect(await pickAdvisor("Honestly I want to die.", list, p, "m")).toEqual({ advisor: list[0].id, picked: false });
    expect(p.calls).toHaveLength(0);
  });
});
