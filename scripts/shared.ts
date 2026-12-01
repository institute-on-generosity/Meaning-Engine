/**
 * Shared by the eval scripts (compare-models, eval-scenarios): estimated prices, and running one
 * scripted conversation exactly as the chat route would.
 */
import { advisorDocuments, conversationSystem, type Advisor } from "../lib/advisors";
import { engineConfig } from "../lib/config";
import { getProvider, type Turn, type Usage } from "../lib/llm";

// Estimated USD per million tokens. Cache writes are 1.25x input; cache reads are the published read
// price. Haiku has two tiers: a request whose prompt is over 100k tokens is billed at `long`.
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };
export const PRICES: Record<string, Price & { long?: Price }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    long: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
};

/** The price that applies to a request with this many prompt tokens. */
export function priceFor(model: string, promptTokens: number): Price | undefined {
  const p = PRICES[model];
  return p?.long && promptTokens > 100_000 ? p.long : p;
}

export function cost(model: string, u: Omit<Usage, "model">): number {
  const p = priceFor(model, u.input + u.cacheRead + u.cacheWrite);
  if (!p) return NaN;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6;
}

export interface Conversation {
  transcript: { role: "user" | "assistant"; content: string; citations: string[] }[];
  /** Everything cited, in order, for the reflection and for citation checks. */
  cited: { title: string; quote: string }[];
  history: Turn[];
  error: string | null;
  cost: number;
  seconds: number;
}

/** Plays the visitor's fixed turns to one advisor on one model, as the chat route would. */
export async function converse(model: string, advisor: Advisor, turns: string[]): Promise<Conversation> {
  const config = engineConfig();
  const documents = advisorDocuments(advisor);
  const system = conversationSystem(advisor);
  const out: Conversation = { transcript: [], cited: [], history: [], error: null, cost: 0, seconds: 0 };
  const started = Date.now();
  try {
    for (const line of turns) {
      out.history.push({ role: "user", content: line });
      out.transcript.push({ role: "user", content: line, citations: [] });
      let text = "";
      const citations: string[] = [];
      for await (const event of getProvider().streamReply({
        model,
        effort: config.llm.chat_effort,
        system,
        history: out.history,
        documents,
        maxTokens: config.llm.max_reply_tokens,
      })) {
        if (event.type === "text") text += event.text;
        else if (event.type === "citation") {
          citations.push(`${event.citation.tag} ${event.citation.title}: "${event.citation.quote}"`);
          out.cited.push({ title: event.citation.title, quote: event.citation.quote });
        } else if (event.type === "usage") out.cost += cost(model, event.usage);
        else if (event.type === "declined") text += "\n\n[model declined]";
        else if (event.type === "truncated") text += "\n\n[cut off at max_reply_tokens]";
      }
      out.history.push({ role: "assistant", content: text });
      out.transcript.push({ role: "assistant", content: text, citations });
      process.stdout.write(".");
    }
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
  }
  out.seconds = (Date.now() - started) / 1000;
  return out;
}

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
