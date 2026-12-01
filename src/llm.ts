// src/llm.ts
// Optional LLM layer for the MCP server. Adds real reasoning to check_role_fit
// and powers the new `ask` tool. Fails GRACEFULLY: if no key is set or the API
// errors, callers fall back to the existing heuristic/keyword behavior, so the
// server never breaks in production.

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

export class NoLLMKeyError extends Error {
  constructor() {
    super("ANTHROPIC_API_KEY not set");
    this.name = "NoLLMKeyError";
  }
}

/**
 * Call Claude with a system prompt and a single user message.
 * Reads ANTHROPIC_API_KEY (required) and ANTHROPIC_MODEL (optional).
 * Throws NoLLMKeyError when no key is configured, so callers can fall back.
 */
export async function callClaude(system: string, user: string, maxTokens = 900): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new NoLLMKeyError();

  // Set ANTHROPIC_MODEL in Vercel to the exact model you have access to.
  // A small/fast model keeps cost low (a fraction of a cent per query).
  const model = process.env.ANTHROPIC_MODEL || "claude-haiku-4-5-20251001";

  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(requestBody(model, system, user, maxTokens)),
  });

  if (!res.ok) {
    const body = await res.text();
    console.error(`[llm] ${model} -> ${res.status}: ${body.slice(0, 300)}`);
    throw new Error(`Anthropic API ${res.status}: ${body.slice(0, 300)}`);
  }

  const data: any = await res.json();
  const text = (data?.content ?? [])
    .filter((b: any) => b?.type === "text")
    .map((b: any) => b.text)
    .join("\n")
    .trim();

  if (!text) {
    console.error(`[llm] ${model} returned no text (stop_reason: ${data?.stop_reason})`);
    throw new Error("Empty LLM response");
  }
  return text;
}

/** Older models (Claude 3 and 4.x) take temperature and spend max_tokens on text only. */
function isLegacy(model: string): boolean {
  return /^claude-(3|haiku-4|sonnet-4|opus-4)/.test(model);
}

/**
 * Newer models (Opus 5.x, Sonnet 5.x, Haiku 5.x and later) always think, count
 * thinking inside max_tokens, and do not take sampling parameters. Give them
 * room to think and keep effort low so a public request stays fast.
 */
function requestBody(model: string, system: string, user: string, maxTokens: number) {
  const messages = [{ role: "user", content: user }];
  if (isLegacy(model)) {
    return { model, max_tokens: maxTokens, temperature: 0, system, messages };
  }
  return {
    model,
    max_tokens: Math.max(maxTokens * 4, 8000),
    output_config: { effort: process.env.ANTHROPIC_EFFORT || "low" },
    system,
    messages,
  };
}
