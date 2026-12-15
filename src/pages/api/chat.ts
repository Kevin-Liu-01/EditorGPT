import type { NextApiRequest, NextApiResponse } from "next";
import { Configuration, OpenAIApi } from "openai";
import { z } from "zod";
import { env } from "../../env.mjs";

const MAX_PROMPT_CHARS = 20_000;
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;

export const config = {
  api: { bodyParser: { sizeLimit: "64kb" } },
};

const openai = new OpenAIApi(new Configuration({ apiKey: env.OPENAI_API_KEY }));

const body = z.object({
  prompt: z.string().trim().min(1).max(MAX_PROMPT_CHARS),
});

// Per-instance memory: a best-effort limit, not a global one.
const hits = new Map<string, { count: number; resetAt: number }>();

/** Returns seconds until the caller may retry, or 0 when the request is allowed. */
function rateLimit(ip: string, now = Date.now()): number {
  if (hits.size > 5_000) {
    for (const [key, hit] of hits) if (hit.resetAt <= now) hits.delete(key);
  }
  const hit = hits.get(ip);
  if (!hit || hit.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return 0;
  }
  hit.count += 1;
  return hit.count > RATE_LIMIT ? Math.ceil((hit.resetAt - now) / 1000) : 0;
}

function clientIp(req: NextApiRequest): string {
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]
    ?.trim();
  return first || req.socket.remoteAddress || "unknown";
}

type Reply = { reply: string } | { error: string };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<Reply>
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const retryAfter = rateLimit(clientIp(req));
  if (retryAfter) {
    res.setHeader("Retry-After", String(retryAfter));
    return res
      .status(429)
      .json({ error: "Too many messages. Try again in a minute." });
  }

  const parsed = body.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Send a message of up to 20,000 characters, code included.",
    });
  }

  try {
    const completion = await openai.createChatCompletion({
      model: "gpt-3.5-turbo",
      messages: [{ role: "user", content: parsed.data.prompt }],
      temperature: 1,
      max_tokens: 256,
      top_p: 1,
      frequency_penalty: 0,
      presence_penalty: 0,
    });
    return res
      .status(200)
      .json({ reply: completion.data.choices[0]?.message?.content ?? "" });
  } catch (error) {
    // Log only the status: the axios error object carries the Authorization header.
    const status =
      (error as { response?: { status?: number } }).response?.status ??
      "no response";
    console.error(`OpenAI request failed: ${status}`);
    return res
      .status(502)
      .json({ error: "EditorGPT couldn't reply. Try again." });
  }
}
