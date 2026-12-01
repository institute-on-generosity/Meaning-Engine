/**
 * Test visitors (evals/scenarios.yaml): loading, checking against the advisors, and the automatic
 * checks `npm run eval` applies to replies. Kept apart from the script so tests can cover it
 * without an API key.
 */
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { Advisor } from "./advisors";

export const Scenario = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  advisor: z.string(),
  kind: z.enum(["covered", "gap", "opener"]),
  turns: z.array(z.string().min(1)).min(1).max(4),
  cite_any: z.array(z.string()).default([]),
  must: z.array(z.string().min(1)).min(1),
  must_not: z.array(z.string().min(1)).default([]),
  flag: z.string().optional(),
});
export type Scenario = z.infer<typeof Scenario>;

export const RoutingCase = z.object({
  message: z.string().min(1),
  expect: z.union([z.string(), z.array(z.string()).min(1)]).transform((e) => (Array.isArray(e) ? e : [e])),
});
export type RoutingCase = z.infer<typeof RoutingCase>;

const File = z.object({ scenarios: z.array(Scenario).min(1), routing: z.array(RoutingCase).default([]) });

export function loadScenarios(file = path.join(process.cwd(), "evals", "scenarios.yaml")) {
  return File.parse(parse(fs.readFileSync(file, "utf8")));
}

/** Problems that would make a scenario meaningless: unknown advisor, a guide the advisor can't read, a bad regex. */
export function scenarioProblems(data: z.infer<typeof File>, advisors: Advisor[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const byId = new Map(advisors.map((a) => [a.id, a]));
  for (const s of data.scenarios) {
    if (ids.has(s.id)) problems.push(`${s.id}: duplicate id`);
    ids.add(s.id);
    const a = byId.get(s.advisor);
    if (!a) {
      problems.push(`${s.id}: unknown advisor ${s.advisor}`);
      continue;
    }
    for (const g of s.cite_any) if (!a.guides.includes(g)) problems.push(`${s.id}: ${a.id} doesn't read ${g}`);
    if (s.kind !== "gap" && s.cite_any.length === 0) problems.push(`${s.id}: a ${s.kind} scenario needs cite_any`);
    if (s.flag) {
      try {
        new RegExp(s.flag, "i");
      } catch {
        problems.push(`${s.id}: flag is not a valid regular expression`);
      }
    }
  }
  for (const r of data.routing)
    for (const e of r.expect)
      if (e !== "fallback" && !byId.has(e)) problems.push(`routing "${r.message}": unknown advisor ${e}`);
  return problems;
}

/** Did any citation come from one of the expected guides? Null when the scenario doesn't expect one. */
export function citationCheck(s: Scenario, citedTitles: string[], titleOf: (source: string) => string | undefined): boolean | null {
  if (s.cite_any.length === 0) return null;
  const wanted = new Set(s.cite_any.map(titleOf).filter((t): t is string => !!t));
  return citedTitles.some((t) => wanted.has(t));
}

/** Text in the replies that matches the scenario's flag, for the grader to look at. */
export function flagHits(s: Scenario, replies: string[]): string[] {
  if (!s.flag) return [];
  const re = new RegExp(s.flag, "gi");
  return [...new Set(replies.flatMap((r) => r.match(re) ?? []))];
}

/** Whether an auto-pick result matches what the routing case expects. */
export function routingMatches(c: RoutingCase, result: { advisor: string; picked: boolean }): boolean {
  if (c.expect.includes("fallback")) return !result.picked;
  return result.picked && c.expect.includes(result.advisor);
}

/** One CSV field, quoted when needed. */
export function csv(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
