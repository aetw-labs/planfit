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

/**
 * Official API list prices per 1M tokens (verified 2026-12-06 from Anthropic,
 * OpenAI, Z.ai, Moonshot, Alibaba, and DeepSeek documentation).
 */
const RATES: Array<{ match: RegExp; rate: ModelApiRate }> = [
  // Anthropic Claude 5.x / 4.x / 3.x
  {
    match: /claude-opus-5/i,
    rate: {
      family: "claude",
      inputPerMTok: 4.0,
      cacheWritePerMTok: 5.0,
      cacheReadPerMTok: 0.2,
      outputPerMTok: 20.0,
    },
  },
  {
    match: /claude-opus-4-5|claude-opus-4\.5/i,
    rate: {
      family: "claude",
      inputPerMTok: 5.0,
      cacheWritePerMTok: 6.25,
      cacheReadPerMTok: 0.5,
      outputPerMTok: 25.0,
    },
  },
  {
    match: /claude.*opus/i,
    rate: {
      family: "claude",
      inputPerMTok: 15.0,
      cacheWritePerMTok: 18.75,
      cacheReadPerMTok: 1.5,
      outputPerMTok: 75.0,
    },
  },
  {
    match: /claude-sonnet-5|claude-fable-5/i,
    rate: {
      family: "claude",
      inputPerMTok: 2.0,
      cacheWritePerMTok: 2.5,
      cacheReadPerMTok: 0.2,
      outputPerMTok: 10.0,
    },
  },
  {
    match: /claude.*sonnet/i,
    rate: {
      family: "claude",
      inputPerMTok: 3.0,
      cacheWritePerMTok: 3.75,
      cacheReadPerMTok: 0.3,
      outputPerMTok: 15.0,
    },
  },
  {
    match: /claude-haiku-5/i,
    rate: {
      family: "claude",
      inputPerMTok: 0.1,
      cacheWritePerMTok: 0.125,
      cacheReadPerMTok: 0.01,
      outputPerMTok: 0.5,
    },
  },
  {
    match: /claude.*haiku/i,
    rate: {
      family: "claude",
      inputPerMTok: 0.8,
      cacheWritePerMTok: 1.0,
      cacheReadPerMTok: 0.08,
      outputPerMTok: 4.0,
    },
  },
  // OpenAI GPT-6 / GPT-5 / Codex / o-series
  {
    match: /gpt-6.*astra/i,
    rate: {
      family: "gpt",
      inputPerMTok: 8.0,
      cacheWritePerMTok: 8.0,
      cacheReadPerMTok: 2.0,
      outputPerMTok: 32.0,
    },
  },
  {
    match: /gpt-6.*luna|gpt-5-nano|gpt-4o-mini/i,
    rate: {
      family: "gpt",
      inputPerMTok: 0.1,
      cacheWritePerMTok: 0.1,
      cacheReadPerMTok: 0.025,
      outputPerMTok: 0.5,
    },
  },
  {
    match: /gpt-6|codex|gpt-5|o3|o4-mini|gpt-4o/i,
    rate: {
      family: "gpt",
      inputPerMTok: 2.0,
      cacheWritePerMTok: 2.0,
      cacheReadPerMTok: 0.5,
      outputPerMTok: 10.0,
    },
  },
  // GLM / DeepSeek / Qwen / Kimi / Gemini
  {
    match: /glm/i,
    rate: {
      family: "glm",
      inputPerMTok: 0.6,
      cacheWritePerMTok: 0.6,
      cacheReadPerMTok: 0.15,
      outputPerMTok: 2.2,
    },
  },
  {
    match: /deepseek/i,
    rate: {
      family: "deepseek",
      inputPerMTok: 0.3,
      cacheWritePerMTok: 0.3,
      cacheReadPerMTok: 0.03,
      outputPerMTok: 1.2,
    },
  },
  {
    match: /kimi|moonshot/i,
    rate: {
      family: "kimi",
      inputPerMTok: 0.6,
      cacheWritePerMTok: 0.6,
      cacheReadPerMTok: 0.15,
      outputPerMTok: 2.5,
    },
  },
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

const DEFAULT_GPT_RATE: ModelApiRate = {
  family: "gpt",
  inputPerMTok: 2.0,
  cacheWritePerMTok: 2.0,
  cacheReadPerMTok: 0.5,
  outputPerMTok: 10.0,
};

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
    cacheReadTokens: number;
    outputTokens: number;
  }
): { family: ModelFamily; costUSD: number } {
  const rate = resolveModelRate(model, defaultFamily);
  const costUSD =
    (tokens.inputTokens / 1_000_000) * rate.inputPerMTok +
    (tokens.cacheCreationTokens / 1_000_000) * rate.cacheWritePerMTok +
    (tokens.cacheReadTokens / 1_000_000) * rate.cacheReadPerMTok +
    (tokens.outputTokens / 1_000_000) * rate.outputPerMTok;
  return { family: rate.family, costUSD };
}
