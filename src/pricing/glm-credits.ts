import type { UsageEvent } from "../types.js";

/**
 * GLM-5.4 credit multipliers published by Z.ai (checked 2026-12-06):
 * https://docs.z.ai/devpack/overview
 * credits = (input x 4.6 + cached input x 1.1 + output x 16) / 10,000,
 * charged at 50% outside Mon-Fri 14:00-18:00 UTC+8.
 */
export function glmCreditsFor(event: UsageEvent): number {
  const credits =
    ((event.inputTokens + event.cacheCreationTokens) * 4.6 +
      event.cacheReadTokens * 1.1 +
      event.outputTokens * 16) /
    10_000;
  const at = new Date(event.timestampMs);
  const weekday = at.getUTCDay() >= 1 && at.getUTCDay() <= 5;
  const peak = weekday && at.getUTCHours() >= 6 && at.getUTCHours() < 10;
  return peak ? credits : credits / 2;
}
