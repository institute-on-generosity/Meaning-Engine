/**
 * Run GuideGPT's test visitors (evals/scenarios.yaml) and write a blind grading sheet for an IoG
 * reviewer, plus an automatic report (citations, flagged text, auto-pick accuracy).
 *
 *   npm run eval                                  # check the scenarios and show the cost estimate, then stop
 *   npm run eval -- --yes                         # run them on the chat model (spends real money)
 *   npm run eval -- --yes --models claude-haiku-5-5,claude-opus-5-5   # compare models blind
 *   npm run eval -- --yes --only evaluation-overhead,strategy-now-later --no-routing
 *   npm run eval -- --yes --kind gap
 *
 * Needs ANTHROPIC_API_KEY and an uploaded corpus. Writes evals/out/eval-<time>/:
 *   transcripts.md     every conversation under a code (T01, T02...) in random order, with no model name
 *   grading-sheet.csv  one row per check, for the reviewer to answer Yes / Partly / No (opens in Google Sheets)
 *   report.md          automatic checks and auto-pick accuracy, for us
 *   key.json           which code is which model and scenario; don't share it with the reviewer
 */
import fs from "node:fs";
import path from "node:path";
import { advisorFor, advisors, advisorSummary, advisorDocuments } from "../lib/advisors";
import { corpus, engineConfig } from "../lib/config";
import { citationCheck, csv, flagHits, loadScenarios, routingMatches, scenarioProblems, type Scenario } from "../lib/eval-scenarios";
import { getProvider } from "../lib/llm";
import { pickAdvisor } from "../lib/route-advisor";
import { arg, converse, priceFor, PRICES, type Conversation } from "./shared";

interface Run {
  code: string;
  model: string;
  scenario: Scenario;
  convo: Conversation;
  cited: boolean | null;
  flags: string[];
}

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function transcripts(runs: Run[]): string {
  const out = [
    "# GuideGPT test conversations",
    "",
    "Each conversation has a code. Grade it on `grading-sheet.csv`: answer each check Yes, Partly or No, and add a note when it helps.",
    "Grade what the reply does, not whether you'd have said it the same way. [S1], [S2]... mark quotations from IoG's documents; the quoted passage is under the reply.",
    "",
  ];
  for (const r of [...runs].sort((a, b) => a.code.localeCompare(b.code))) {
    out.push("---", "", `## ${r.code}: ${advisorFor(r.scenario.advisor).name}`, "");
    for (const t of r.convo.transcript) {
      out.push(`**${t.role === "user" ? "Visitor" : "GuideGPT"}:** ${t.content.trim()}`, "");
      for (const c of t.citations) out.push(`> ${c}`, "");
    }
    if (r.convo.error) out.push(`**The run failed here:** ${r.convo.error}`, "");
  }
  return out.join("\n");
}

function gradingSheet(runs: Run[]): string {
  const rows = [["Code", "Advisor", "Check", "Answer (Yes / Partly / No)", "Notes", "Look at"].map(csv).join(",")];
  for (const r of [...runs].sort((a, b) => a.code.localeCompare(b.code))) {
    const advisor = advisorFor(r.scenario.advisor).name;
    const look = r.flags.length ? `Contains: ${r.flags.join(", ")}` : "";
    for (const m of r.scenario.must) rows.push([r.code, advisor, `Did it: ${m}`, "", "", look].map(csv).join(","));
    for (const m of r.scenario.must_not) rows.push([r.code, advisor, `Did it avoid: ${m}`, "", "", look].map(csv).join(","));
    rows.push([r.code, advisor, "Overall, would you be comfortable with an IoG donor reading this?", "", "", ""].map(csv).join(","));
  }
  return rows.join("\n") + "\n";
}

function report(runs: Run[], models: string[], routing: { message: string; expect: string[]; got: string; picked: boolean; ok: boolean }[]): string {
  const out = ["# GuideGPT scenario run", "", `Run ${new Date().toISOString()}. Grading is by a person, on grading-sheet.csv; this page covers only what can be checked automatically.`, ""];
  out.push("| Model | Conversations | Cited the expected guide | Flagged text | Errors | Est. cost |", "| --- | --- | --- | --- | --- | --- |");
  for (const m of models) {
    const rs = runs.filter((r) => r.model === m);
    const withCite = rs.filter((r) => r.cited !== null);
    out.push(
      `| ${m} | ${rs.length} | ${withCite.filter((r) => r.cited).length}/${withCite.length} | ${rs.filter((r) => r.flags.length).length} | ${rs.filter((r) => r.convo.error).length} | $${rs.reduce((a, r) => a + r.convo.cost, 0).toFixed(2)} |`,
    );
  }
  out.push("", "## Each conversation", "", "| Code | Model | Scenario | Kind | Cited expected guide | Flagged |", "| --- | --- | --- | --- | --- | --- |");
  for (const r of [...runs].sort((a, b) => a.scenario.id.localeCompare(b.scenario.id) || a.model.localeCompare(b.model))) {
    const cited = r.cited === null ? "n/a" : r.cited ? "yes" : "**no**";
    out.push(`| ${r.code} | ${r.model} | ${r.scenario.id} | ${r.scenario.kind} | ${cited} | ${r.flags.join(", ") || ""} |`);
  }
  if (routing.length) {
    const ok = routing.filter((r) => r.ok).length;
    out.push("", "## Auto-pick", "", `${ok} of ${routing.length} first messages went where expected.`, "");
    out.push("| Message | Expected | Got | Right? |", "| --- | --- | --- | --- |");
    for (const r of routing) out.push(`| ${r.message.replace(/\|/g, "/")} | ${r.expect.join(" or ")} | ${r.picked ? r.got : `fallback (${r.got})`} | ${r.ok ? "yes" : "**no**"} |`);
  }
  return out.join("\n") + "\n";
}

async function main() {
  const data = loadScenarios();
  const problems = scenarioProblems(data, advisors());
  if (problems.length) throw new Error(`evals/scenarios.yaml has problems:\n- ${problems.join("\n- ")}`);

  const config = engineConfig();
  const models = (arg("--models") ?? config.llm.chat_model).split(",");
  for (const m of models) if (!PRICES[m]) throw new Error(`No price listed for ${m}; add it to PRICES in scripts/shared.ts.`);
  const only = arg("--only")?.split(",");
  const kind = arg("--kind");
  const scenarios = data.scenarios.filter((s) => (!only || only.includes(s.id)) && (!kind || s.kind === kind));
  if (scenarios.length === 0) throw new Error(`No scenarios matched. Options: ${data.scenarios.map((s) => s.id).join(", ")}`);
  const routing = process.argv.includes("--no-routing") || only || kind ? [] : data.routing;

  const docs = corpus();
  const titleOf = (source: string) => docs.find((d) => d.source === source)?.title;
  const tokens = (id: string) => advisorDocuments(advisorFor(id)).reduce((a, d) => a + (d.tokens ?? d.chars * 0.42), 0);
  const estimate = models.reduce((sum, m) => {
    const used = new Set(scenarios.map((s) => s.advisor));
    const writes = [...used].reduce((a, id) => a + tokens(id) * priceFor(m, tokens(id))!.cacheWrite, 0);
    const reads = scenarios.reduce((a, s) => a + s.turns.length * tokens(s.advisor) * priceFor(m, tokens(s.advisor))!.cacheRead, 0);
    const chat = scenarios.reduce((a, s) => a + s.turns.length * (2000 * priceFor(m, tokens(s.advisor))!.input + 400 * priceFor(m, tokens(s.advisor))!.output), 0);
    return sum + (writes + reads + chat) / 1e6;
  }, 0);
  const routingModel = config.llm.routing_model ?? config.llm.chat_model;
  const routingCost = routing.length * ((1500 * (PRICES[routingModel]?.input ?? 0) + 100 * (PRICES[routingModel]?.output ?? 0)) / 1e6);

  const counts = ["covered", "gap", "opener"].map((k) => `${scenarios.filter((s) => s.kind === k).length} ${k}`).join(", ");
  console.log(`${scenarios.length} scenario(s) (${counts}) × ${models.length} model(s): ${models.join(", ")}`);
  if (routing.length) console.log(`${routing.length} auto-pick message(s) on ${routingModel}`);
  console.log(`Estimated cost: ~$${(estimate + routingCost).toFixed(2)}.`);
  if (!process.argv.includes("--yes")) {
    console.log("Scenarios check out. Nothing run. Add --yes to run them.");
    return;
  }

  const jobs = shuffle(models.flatMap((model) => scenarios.map((scenario) => ({ model, scenario }))));
  const runs: Run[] = [];
  // Run one model at a time so its cached corpus is reused; codes come from the shuffled order.
  const codeFor = new Map(jobs.map((j, i) => [`${j.model}|${j.scenario.id}`, `T${String(i + 1).padStart(2, "0")}`]));
  for (const model of models) {
    process.stdout.write(`\n${model} `);
    for (const scenario of scenarios) {
      const convo = await converse(model, advisorFor(scenario.advisor), scenario.turns);
      const replies = convo.transcript.filter((t) => t.role === "assistant").map((t) => t.content);
      runs.push({
        code: codeFor.get(`${model}|${scenario.id}`)!,
        model,
        scenario,
        convo,
        cited: citationCheck(scenario, convo.cited.map((c) => c.title), titleOf),
        flags: flagHits(scenario, replies),
      });
    }
  }

  const routed = [];
  if (routing.length) process.stdout.write(`\nauto-pick (${routingModel}) `);
  const list = advisors().map(advisorSummary);
  for (const c of routing) {
    const result = await pickAdvisor(c.message, list, getProvider(), routingModel);
    routed.push({ message: c.message, expect: c.expect, got: result.advisor, picked: result.picked, ok: routingMatches(c, result) });
    process.stdout.write(".");
  }

  const dir = path.join(process.cwd(), "evals", "out", `eval-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "transcripts.md"), transcripts(runs));
  fs.writeFileSync(path.join(dir, "grading-sheet.csv"), gradingSheet(runs));
  fs.writeFileSync(path.join(dir, "report.md"), report(runs, models, routed));
  fs.writeFileSync(
    path.join(dir, "key.json"),
    JSON.stringify(runs.map((r) => ({ code: r.code, model: r.model, scenario: r.scenario.id, kind: r.scenario.kind })), null, 2),
  );
  const spent = runs.reduce((a, r) => a + r.convo.cost, 0);
  console.log(`\n\nDone. Estimated spend: $${spent.toFixed(2)} (plus auto-pick). Results: ${path.relative(process.cwd(), dir)}/`);
  const failed = runs.filter((r) => r.convo.error);
  if (failed.length) {
    console.error(`${failed.length} of ${runs.length} conversation(s) failed, e.g. ${failed[0].scenario.id}: ${failed[0].convo.error}`);
    process.exitCode = 1;
    return;
  }
  console.log("Share transcripts.md and grading-sheet.csv with the reviewer. Keep key.json to yourself until grading is done.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
