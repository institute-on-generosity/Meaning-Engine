import { z, ZodError } from "zod";
import { advisorSummary, advisors } from "@/lib/advisors";
import { engineConfig } from "@/lib/config";
import { guard } from "@/lib/guard";
import { getProvider } from "@/lib/llm";
import { pickAdvisor } from "@/lib/route-advisor";

export const runtime = "nodejs";
export const maxDuration = 20;

/** POST {"message": "…"} -> {"advisor": "<id>", "picked": true|false}. Never fails the visitor: on any problem it returns the default advisor. */
export async function POST(req: Request) {
  const config = engineConfig();
  const blocked = guard(req, "advisor", config.limits.advisor_picks_per_ip_per_10_min, 10 * 60_000);
  if (blocked) return blocked;

  let message: string;
  try {
    ({ message } = z
      .object({ message: z.string().trim().min(1).max(config.session.max_message_chars) })
      .parse(await req.json()));
  } catch (err) {
    const detail = err instanceof ZodError ? err.issues[0]?.message : "invalid JSON";
    return Response.json({ error: `Bad request: ${detail}` }, { status: 400 });
  }

  const result = await pickAdvisor(
    message,
    advisors().map(advisorSummary),
    getProvider(),
    config.llm.routing_model ?? config.llm.chat_model,
  );
  return Response.json(result);
}
