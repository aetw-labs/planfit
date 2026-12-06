import type { AgentKind, AgentSummary, UsageEvent } from "../types.js";

export interface RollingWindowBreachResult {
  peakCount: number;
  breachDays: string[];
}

export interface UsageProfile {
  days: number;
  sinceIso: string;
  untilIso: string;
  events: UsageEvent[];
  byAgent: Record<AgentKind, AgentSummary>;
  totals: {
    sessions: number;
    userMessages: number;
    turns: number;
    totalInputTokens: number;
    uncachedInputTokens: number;
    cacheCreationTokens: number;
    cacheReadTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
    totalTokens: number;
    apiCostUSD: number;
    monthlyEquivalentApiUSD: number;
  };
  peakRolling5hTurns: number;
  peakWeeklyTurns: number;
  activeDays: number;
}

function emptyAgentSummary(agent: AgentKind): AgentSummary {
  return {
    agent,
    sessions: 0,
    userMessages: 0,
    turns: 0,
    totalInputTokens: 0,
    uncachedInputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
    totalTokens: 0,
    apiCostUSD: 0,
  };
}

export function buildUsageProfile(
  events: UsageEvent[],
  options: { days: number; sinceMs: number; untilMs: number }
): UsageProfile {
  const sorted = [...events].sort((a, b) => a.timestampMs - b.timestampMs);
  const summaries: Record<AgentKind, AgentSummary> = {
    "claude-code": emptyAgentSummary("claude-code"),
    codex: emptyAgentSummary("codex"),
  };
  const sessionSets: Record<AgentKind, Set<string>> = {
    "claude-code": new Set(),
    codex: new Set(),
  };
  const activeDaySet = new Set<string>();

  for (const ev of sorted) {
    const sum = summaries[ev.agent];
    sessionSets[ev.agent].add(ev.sessionId);
    activeDaySet.add(ev.day);

    const totalInput =
      ev.inputTokens + ev.cacheCreationTokens + ev.cacheReadTokens;
    const totalTokens = totalInput + ev.outputTokens;

    sum.turns += 1;
    if (ev.startsUserMessage) sum.userMessages += 1;
    sum.totalInputTokens += totalInput;
    sum.uncachedInputTokens += ev.inputTokens;
    sum.cacheCreationTokens += ev.cacheCreationTokens;
    sum.cacheReadTokens += ev.cacheReadTokens;
    sum.outputTokens += ev.outputTokens;
    sum.reasoningOutputTokens += ev.reasoningOutputTokens;
    sum.totalTokens += totalTokens;
    sum.apiCostUSD += ev.apiCostUSD;
  }

  summaries["claude-code"].sessions = sessionSets["claude-code"].size;
  summaries.codex.sessions = sessionSets.codex.size;

  const totalSessions =
    summaries["claude-code"].sessions + summaries.codex.sessions;
  const totalTurns = summaries["claude-code"].turns + summaries.codex.turns;
  const totalInputTokens =
    summaries["claude-code"].totalInputTokens + summaries.codex.totalInputTokens;
  const uncachedInputTokens =
    summaries["claude-code"].uncachedInputTokens +
    summaries.codex.uncachedInputTokens;
  const cacheCreationTokens =
    summaries["claude-code"].cacheCreationTokens +
    summaries.codex.cacheCreationTokens;
  const cacheReadTokens =
    summaries["claude-code"].cacheReadTokens + summaries.codex.cacheReadTokens;
  const outputTokens =
    summaries["claude-code"].outputTokens + summaries.codex.outputTokens;
  const reasoningOutputTokens =
    summaries["claude-code"].reasoningOutputTokens +
    summaries.codex.reasoningOutputTokens;
  const totalTokens =
    summaries["claude-code"].totalTokens + summaries.codex.totalTokens;
  const apiCostUSD =
    summaries["claude-code"].apiCostUSD + summaries.codex.apiCostUSD;

  const monthlyScale = 30 / Math.max(1, options.days);
  const monthlyEquivalentApiUSD = apiCostUSD * monthlyScale;

  const peakRolling5hTurns = computeRollingTurnBreaches(
    sorted,
    5,
    Number.MAX_SAFE_INTEGER
  ).peakCount;
  const peakWeeklyTurns = computeRollingTurnBreaches(
    sorted,
    24 * 7,
    Number.MAX_SAFE_INTEGER
  ).peakCount;

  return {
    days: options.days,
    sinceIso: new Date(options.sinceMs).toISOString().slice(0, 10),
    untilIso: new Date(options.untilMs).toISOString().slice(0, 10),
    events: sorted,
    byAgent: summaries,
    totals: {
      sessions: totalSessions,
      userMessages:
        summaries["claude-code"].userMessages + summaries.codex.userMessages,
      turns: totalTurns,
      totalInputTokens,
      uncachedInputTokens,
      cacheCreationTokens,
      cacheReadTokens,
      outputTokens,
      reasoningOutputTokens,
      totalTokens,
      apiCostUSD,
      monthlyEquivalentApiUSD,
    },
    peakRolling5hTurns,
    peakWeeklyTurns,
    activeDays: activeDaySet.size,
  };
}

/**
 * Sliding window check over sorted events: counts turns inside any `windowHours`
 * span and returns peak turn count + distinct UTC calendar days where count > cap.
 */
export function computeRollingTurnBreaches(
  events: UsageEvent[],
  windowHours: number,
  cap: number
): RollingWindowBreachResult {
  if (events.length === 0) {
    return { peakCount: 0, breachDays: [] };
  }

  const windowMs = windowHours * 3600 * 1000;
  let left = 0;
  let peakCount = 0;
  const breachDaySet = new Set<string>();

  for (let right = 0; right < events.length; right++) {
    while (events[right].timestampMs - events[left].timestampMs > windowMs) {
      left += 1;
    }
    const count = right - left + 1;
    if (count > peakCount) {
      peakCount = count;
    }
    if (count > cap) {
      breachDaySet.add(events[right].day);
    }
  }

  return {
    peakCount,
    breachDays: [...breachDaySet].sort(),
  };
}

/**
 * Replays cumulative API USD spend across 30-day billing cycles and returns
 * how many distinct calendar days in the window occur after a monthly USD credit pool runs out.
 */
export function computeMonthlyUsdCapBreaches(
  events: UsageEvent[],
  monthlyAllowanceUSD: number,
  sinceMs: number
): { hitDays: string[]; usedUSDPer30d: number } {
  if (events.length === 0) {
    return { hitDays: [], usedUSDPer30d: 0 };
  }

  const cycleMs = 30 * 24 * 3600 * 1000;
  const cycleSpend = new Map<number, number>();
  const hitDaySet = new Set<string>();
  let totalUsd = 0;

  for (const ev of events) {
    totalUsd += ev.apiCostUSD;
    const cycleIdx = Math.max(0, Math.floor((ev.timestampMs - sinceMs) / cycleMs));
    const nextSpend = (cycleSpend.get(cycleIdx) ?? 0) + ev.apiCostUSD;
    cycleSpend.set(cycleIdx, nextSpend);
    if (nextSpend > monthlyAllowanceUSD) {
      hitDaySet.add(ev.day);
    }
  }

  return {
    hitDays: [...hitDaySet].sort(),
    usedUSDPer30d: totalUsd,
  };
}

/** Days a credit allowance runs out, over a rolling window and 7-day cycles. */
export function computeCreditBreaches(
  events: UsageEvent[],
  creditsFor: (event: UsageEvent) => number,
  caps: { hours: number; rolling: number; weekly: number },
  sinceMs: number
): { hitDays: string[]; peakRolling: number; peakWeekly: number } {
  const windowMs = caps.hours * 3600 * 1000;
  const weekMs = 7 * 24 * 3600 * 1000;
  const credits = events.map(creditsFor);
  const weekly = new Map<number, number>();
  const hitDays = new Set<string>();
  let left = 0;
  let rolling = 0;
  let peakRolling = 0;
  let peakWeekly = 0;

  events.forEach((ev, i) => {
    rolling += credits[i];
    while (ev.timestampMs - events[left].timestampMs > windowMs) {
      rolling -= credits[left];
      left += 1;
    }
    const week = Math.floor((ev.timestampMs - sinceMs) / weekMs);
    const weekTotal = (weekly.get(week) ?? 0) + credits[i];
    weekly.set(week, weekTotal);
    peakRolling = Math.max(peakRolling, rolling);
    peakWeekly = Math.max(peakWeekly, weekTotal);
    if (rolling > caps.rolling || weekTotal > caps.weekly) hitDays.add(ev.day);
  });

  return { hitDays: [...hitDays].sort(), peakRolling, peakWeekly };
}
