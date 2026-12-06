import type { ModelFamily } from "coding-plans";

export interface ModelApiRate {
  family: ModelFamily;
  /** USD per 1M uncached input tokens */
  inputPerMTok: number;
  /** USD per 1M cache-write tokens */
  cacheWritePerMTok: number;
  /** USD per 1M cache-read tokens */
  cacheReadPerMTok: number;
  /** USD per 1M output tokens */
  outputPerMTok: number;
}

function rate(
  family: ModelFamily,
  inputPerMTok: number,
  cacheWritePerMTok: number,
  cacheReadPerMTok: number,
  outputPerMTok: number
): ModelApiRate {
  return {
    family,
    inputPerMTok,
    cacheWritePerMTok,
    cacheReadPerMTok,
    outputPerMTok,
  };
}

/**
 * API list prices per 1M tokens, checked 2026-12-06 against vendor pricing
 * pages and models.dev. First match wins, so specific versions come first.
 * Long-context surcharges and batch discounts are not modeled.
 */
const RATES: Array<{ match: RegExp; rate: ModelApiRate }> = [
  // Anthropic. Cache writes are the 5-minute rate; 1-hour writes cost 2x input.
  { match: /claude-(fable|mythos)-5-2/i, rate: rate("claude", 8, 10, 0.2, 40) },
  { match: /claude-(fable|mythos)-5-1/i, rate: rate("claude", 10, 12.5, 0.25, 50) },
  { match: /claude-(fable|mythos)/i, rate: rate("claude", 10, 12.5, 1, 50) },
  { match: /claude-opus-5-5/i, rate: rate("claude", 4, 5, 0.2, 20) },
  { match: /claude-opus-(5|4-[5-9])(?!\d)/i, rate: rate("claude", 5, 6.25, 0.5, 25) },
  { match: /claude.*opus/i, rate: rate("claude", 15, 18.75, 1.5, 75) },
  { match: /claude-sonnet-5-5/i, rate: rate("claude", 2, 2.5, 0.1, 10) },
  { match: /claude-sonnet-5/i, rate: rate("claude", 2, 2.5, 0.2, 10) },
  { match: /claude.*sonnet/i, rate: rate("claude", 3, 3.75, 0.3, 15) },
  { match: /claude-haiku-5/i, rate: rate("claude", 0.1, 0.125, 0.01, 0.5) },
  { match: /claude-haiku-4-5/i, rate: rate("claude", 1, 1.25, 0.1, 5) },
  { match: /claude.*haiku/i, rate: rate("claude", 0.8, 1, 0.08, 4) },
  // OpenAI
  { match: /gpt-6\.2-astra/i, rate: rate("gpt", 8, 10, 0.4, 40) },
  { match: /gpt-6.*astra/i, rate: rate("gpt", 10, 12.5, 1, 50) },
  { match: /gpt-6.*luna/i, rate: rate("gpt", 0.1, 0.125, 0.01, 0.5) },
  { match: /gpt-6.*terra/i, rate: rate("gpt", 1, 1.25, 0.05, 5) },
  { match: /gpt-6\.[12]/i, rate: rate("gpt", 2, 2.5, 0.1, 10) },
  { match: /gpt-6/i, rate: rate("gpt", 2, 2.5, 0.2, 10) },
  { match: /gpt-5\.6-luna/i, rate: rate("gpt", 0.2, 0.25, 0.02, 1.2) },
  { match: /gpt-5\.6-terra/i, rate: rate("gpt", 2, 2.5, 0.2, 12) },
  { match: /gpt-5\.[56]/i, rate: rate("gpt", 5, 6.25, 0.5, 30) },
  { match: /gpt-5\.4-mini/i, rate: rate("gpt", 0.75, 0.75, 0.075, 4.5) },
  { match: /gpt-5\.4/i, rate: rate("gpt", 2.5, 2.5, 0.25, 15) },
  { match: /gpt-5\.[23]/i, rate: rate("gpt", 1.75, 1.75, 0.175, 14) },
  { match: /gpt-5-mini/i, rate: rate("gpt", 0.25, 0.25, 0.025, 2) },
  { match: /gpt-5-nano/i, rate: rate("gpt", 0.05, 0.05, 0.005, 0.4) },
  { match: /gpt-5/i, rate: rate("gpt", 1.25, 1.25, 0.125, 10) },
  // Other vendors (Claude Code can be routed to these)
  { match: /glm-5\.3-flash/i, rate: rate("glm", 0.15, 0.15, 0.03, 0.5) },
  { match: /glm-5/i, rate: rate("glm", 1.4, 1.4, 0.26, 4.4) },
  { match: /glm/i, rate: rate("glm", 0.6, 0.6, 0.11, 2.2) },
  { match: /deepseek.*pro/i, rate: rate("deepseek", 1.32, 1.32, 0.044, 3.96) },
  { match: /deepseek/i, rate: rate("deepseek", 0.3, 0.3, 0.006, 1.2) },
  { match: /kimi-k3\.1/i, rate: rate("kimi", 2, 2, 0.2, 10) },
  { match: /kimi-k3/i, rate: rate("kimi", 3, 3, 0.3, 15) },
  { match: /kimi|moonshot/i, rate: rate("kimi", 0.95, 0.95, 0.16, 4) },
  {
    match: /qwen/i,
    rate: {
      family: "qwen",
      inputPerMTok: 0.4,
      cacheWritePerMTok: 0.4,
      cacheReadPerMTok: 0.1,
      outputPerMTok: 1.6,
    },
  },
  {
    match: /gemini/i,
    rate: {
      family: "gemini",
      inputPerMTok: 1.25,
      cacheWritePerMTok: 1.25,
      cacheReadPerMTok: 0.31,
      outputPerMTok: 10.0,
    },
  },
];

const DEFAULT_CLAUDE_RATE: ModelApiRate = {
  family: "claude",
  inputPerMTok: 3.0,
  cacheWritePerMTok: 3.75,
  cacheReadPerMTok: 0.3,
  outputPerMTok: 15.0,
};

const DEFAULT_GPT_RATE: ModelApiRate = rate("gpt", 2, 2.5, 0.1, 10);

export function resolveModelRate(
  model: string,
  defaultFamily: "claude" | "gpt"
): ModelApiRate {
  for (const entry of RATES) {
    if (entry.match.test(model)) {
      return entry.rate;
    }
  }
  return defaultFamily === "claude" ? DEFAULT_CLAUDE_RATE : DEFAULT_GPT_RATE;
}

export function computeTurnApiCostUSD(
  model: string,
  defaultFamily: "claude" | "gpt",
  tokens: {
    inputTokens: number;
    cacheCreationTokens: number;
    /** Subset of cacheCreationTokens written with a 1-hour TTL (2x input price) */
    cacheCreation1hTokens?: number;
    cacheReadTokens: number;
    outputTokens: number;
  }
): { family: ModelFamily; costUSD: number } {
  const rate = resolveModelRate(model, defaultFamily);
  const write1h = tokens.cacheCreation1hTokens ?? 0;
  const costUSD =
    (tokens.inputTokens / 1_000_000) * rate.inputPerMTok +
    ((tokens.cacheCreationTokens - write1h) / 1_000_000) *
      rate.cacheWritePerMTok +
    (write1h / 1_000_000) * rate.inputPerMTok * 2 +
    (tokens.cacheReadTokens / 1_000_000) * rate.cacheReadPerMTok +
    (tokens.outputTokens / 1_000_000) * rate.outputPerMTok;
  return { family: rate.family, costUSD };
}
