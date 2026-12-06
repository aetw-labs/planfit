import type {
  CodingPlansDataset,
  FlattenedCodingPlan,
  LimitWindow,
} from "coding-plans";
import {
  computeMonthlyUsdCapBreaches,
  computeRollingTurnBreaches,
  type UsageProfile,
} from "./usage/windows.js";

export type PlanFitVerdictKind =
  | "cheapest_fit"
  | "fits"
  | "borderline"
  | "too_small"
  | "limit_not_published"
  | "reference";

export interface PlanEvaluation {
  planId: string;
  toolId: string;
  toolName: string;
  planName: string;
  displayName: string;
  priceMonthlyUSD: number;
  priceLabel: string;
  limitStatus: string;
  verdict: PlanFitVerdictKind;
  verdictLabel: string;
  hitDaysCount: number;
  published: boolean;
}

export interface SimulationReport {
  generatedAt: string;
  dataVersion: string;
  dataVerifiedOn: string;
  profile: Omit<UsageProfile, "events">;
  evaluations: PlanEvaluation[];
  cheapestPublishedFit: PlanEvaluation | null;
  apiPayAsYouGoMonthlyUSD: number;
}

function formatMoney(usd: number): string {
  if (usd === 0) return "$0";
  if (Number.isInteger(usd)) return `$${usd}`;
  return `$${usd.toFixed(2)}`;
}

function evaluatePublishedPlan(
  plan: FlattenedCodingPlan,
  profile: UsageProfile,
  sinceMs: number
): Omit<PlanEvaluation, "verdictLabel"> {
  const displayName = `${plan.toolName} ${plan.plan}`;
  const priceLabel = formatMoney(plan.priceMonthlyUSD);

  // 1. Check USD-denominated monthly credit pools (e.g. GitHub Copilot AI Credits)
  const usdCreditWin = plan.limits.windows.find(
    (w: LimitWindow) =>
      w.kind === "monthly" &&
      w.unit === "credits" &&
      typeof w.amount === "number" &&
      typeof w.creditValueUSD === "number"
  );

  if (
    usdCreditWin &&
    typeof usdCreditWin.amount === "number" &&
    typeof usdCreditWin.creditValueUSD === "number"
  ) {
    const allowanceUSD = usdCreditWin.amount * usdCreditWin.creditValueUSD;
    const { hitDays } = computeMonthlyUsdCapBreaches(
      profile.events,
      allowanceUSD,
      sinceMs
    );
    const monthlyPct =
      allowanceUSD > 0
        ? Math.round((profile.totals.monthlyEquivalentApiUSD / allowanceUSD) * 100)
        : 0;

    if (hitDays.length === 0 && profile.totals.monthlyEquivalentApiUSD <= allowanceUSD) {
      return {
        planId: plan.id,
        toolId: plan.toolId,
        toolName: plan.toolName,
        planName: plan.plan,
        displayName,
        priceMonthlyUSD: plan.priceMonthlyUSD,
        priceLabel,
        limitStatus: `never (${monthlyPct}% of $${allowanceUSD} pool)`,
        verdict: "fits",
        hitDaysCount: 0,
        published: true,
      };
    }

    const daysHit = Math.max(1, hitDays.length);
    return {
      planId: plan.id,
      toolId: plan.toolId,
      toolName: plan.toolName,
      planName: plan.plan,
      displayName,
      priceMonthlyUSD: plan.priceMonthlyUSD,
      priceLabel,
      limitStatus: `on ${daysHit} of ${profile.days} days (${monthlyPct}% of $${allowanceUSD} pool)`,
      verdict: "too_small",
      hitDaysCount: daysHit,
      published: true,
    };
  }

  // 2. Check rolling message caps (e.g. Codex Plus 17-180 messages / 5h)
  const msgWin = plan.limits.windows.find(
    (w: LimitWindow) =>
      w.kind === "rolling" &&
      w.unit === "messages" &&
      typeof w.amount === "number"
  );

  if (msgWin && typeof msgWin.amount === "number") {
    const hours = msgWin.hours ?? 5;
    const minCap = msgWin.minAmount ?? msgWin.amount;
    const maxCap = msgWin.maxAmount ?? msgWin.amount;

    const strictCheck = computeRollingTurnBreaches(profile.events, hours, minCap);
    const generousCheck = computeRollingTurnBreaches(profile.events, hours, maxCap);

    if (strictCheck.breachDays.length === 0) {
      return {
        planId: plan.id,
        toolId: plan.toolId,
        toolName: plan.toolName,
        planName: plan.plan,
        displayName,
        priceMonthlyUSD: plan.priceMonthlyUSD,
        priceLabel,
        limitStatus: `never (peak ${strictCheck.peakCount}/${minCap} turns in ${hours}h)`,
        verdict: "fits",
        hitDaysCount: 0,
        published: true,
      };
    }

    if (generousCheck.breachDays.length > 0) {
      return {
        planId: plan.id,
        toolId: plan.toolId,
        toolName: plan.toolName,
        planName: plan.plan,
        displayName,
        priceMonthlyUSD: plan.priceMonthlyUSD,
        priceLabel,
        limitStatus: `on ${generousCheck.breachDays.length} of ${profile.days} days (peak ${generousCheck.peakCount} turns/${hours}h)`,
        verdict: "too_small",
        hitDaysCount: generousCheck.breachDays.length,
        published: true,
      };
    }

    return {
      planId: plan.id,
      toolId: plan.toolId,
      toolName: plan.toolName,
      planName: plan.plan,
      displayName,
      priceMonthlyUSD: plan.priceMonthlyUSD,
      priceLabel,
      limitStatus: `on ${strictCheck.breachDays.length} days if ${minCap}/${hours}h cap (peak ${strictCheck.peakCount}; range ${minCap}–${maxCap})`,
      verdict: "borderline",
      hitDaysCount: strictCheck.breachDays.length,
      published: true,
    };
  }

  // 3. Plans with published credit numbers where vendor does not publish tokens-per-credit (GLM, Qwen)
  const creditWins = plan.limits.windows.filter(
    (w: LimitWindow) => w.unit === "credits" && typeof w.amount === "number"
  );
  if (creditWins.length > 0) {
    // Lower bound check: 1 turn consumes at least 1 credit.
    for (const w of creditWins) {
      const cap = w.amount as number;
      if (w.kind === "rolling" && w.hours) {
        const check = computeRollingTurnBreaches(profile.events, w.hours, cap);
        if (check.breachDays.length > 0) {
          return {
            planId: plan.id,
            toolId: plan.toolId,
            toolName: plan.toolName,
            planName: plan.plan,
            displayName,
            priceMonthlyUSD: plan.priceMonthlyUSD,
            priceLabel,
            limitStatus: `on ${check.breachDays.length} of ${profile.days} days (>${cap} turns/${w.hours}h)`,
            verdict: "too_small",
            hitDaysCount: check.breachDays.length,
            published: true,
          };
        }
      }
    }

    return {
      planId: plan.id,
      toolId: plan.toolId,
      toolName: plan.toolName,
      planName: plan.plan,
      displayName,
      priceMonthlyUSD: plan.priceMonthlyUSD,
      priceLabel,
      limitStatus: `limit not published in tokens (${plan.limits.text})`,
      verdict: "limit_not_published",
      hitDaysCount: 0,
      published: false,
    };
  }

  return {
    planId: plan.id,
    toolId: plan.toolId,
    toolName: plan.toolName,
    planName: plan.plan,
    displayName,
    priceMonthlyUSD: plan.priceMonthlyUSD,
    priceLabel,
    limitStatus: "limit not published",
    verdict: "limit_not_published",
    hitDaysCount: 0,
    published: false,
  };
}

function verdictLabelFor(verdict: PlanFitVerdictKind): string {
  switch (verdict) {
    case "cheapest_fit":
      return "✅ cheapest fit";
    case "fits":
      return "✅ fits";
    case "borderline":
      return "⚠️ borderline";
    case "too_small":
      return "⚠️ too small";
    case "limit_not_published":
      return "— not published";
    case "reference":
      return "reference";
  }
}

export function simulatePlans(
  dataset: CodingPlansDataset,
  profile: UsageProfile,
  sinceMs: number
): SimulationReport {
  const rawEvaluations: Array<Omit<PlanEvaluation, "verdictLabel">> = [];

  for (const plan of dataset.plans) {
    const isPayg = plan.limits.windows.some((w) => w.kind === "pay-as-you-go");
    if (isPayg) {
      const monthScale = 30 / Math.max(1, profile.days);
      const estMonthly =
        plan.toolId === "deepseek"
          ? ((profile.totals.uncachedInputTokens + profile.totals.cacheCreationTokens) /
              1_000_000 *
              0.3 +
              (profile.totals.cacheReadTokens / 1_000_000) * 0.03 +
              (profile.totals.outputTokens / 1_000_000) * 1.2) *
            monthScale
          : plan.toolId === "openrouter"
            ? profile.totals.monthlyEquivalentApiUSD * 1.055
            : profile.totals.monthlyEquivalentApiUSD;
      rawEvaluations.push({
        planId: plan.id,
        toolId: plan.toolId,
        toolName: plan.toolName,
        planName: plan.plan,
        displayName:
          plan.toolId === "deepseek"
            ? "DeepSeek API (pay-as-you-go)"
            : `${plan.toolName} (${plan.plan})`,
        priceMonthlyUSD: Number(estMonthly.toFixed(2)),
        priceLabel: `≈ ${formatMoney(estMonthly)}`,
        limitStatus:
          plan.toolId === "deepseek"
            ? "n/a (if routed to DeepSeek)"
            : "n/a (pay per token)",
        verdict: "reference",
        hitDaysCount: 0,
        published: false,
      });
      continue;
    }

    // Skip $0 trial plans unless usage is 0 turns
    if (plan.priceMonthlyUSD === 0 && profile.totals.turns > 0) {
      continue;
    }

    if (plan.limits.published) {
      rawEvaluations.push(evaluatePublishedPlan(plan, profile, sinceMs));
    } else {
      const extraNote =
        plan.extraCostModels.includes("claude") ||
        plan.extraCostModels.includes("gpt")
          ? "; Claude/GPT billed at API rate"
          : "";
      rawEvaluations.push({
        planId: plan.id,
        toolId: plan.toolId,
        toolName: plan.toolName,
        planName: plan.plan,
        displayName: `${plan.toolName} ${plan.plan}`,
        priceMonthlyUSD: plan.priceMonthlyUSD,
        priceLabel: formatMoney(plan.priceMonthlyUSD),
        limitStatus: `limit not published${extraNote}`,
        verdict: "limit_not_published",
        hitDaysCount: 0,
        published: false,
      });
    }
  }

  // Add direct vendor API pay-as-you-go reference row
  const apiPaygUSD = Number(profile.totals.monthlyEquivalentApiUSD.toFixed(2));
  rawEvaluations.push({
    planId: "api-pay-as-you-go",
    toolId: "api-direct",
    toolName: "API pay-as-you-go",
    planName: "Direct",
    displayName: "API pay-as-you-go",
    priceMonthlyUSD: apiPaygUSD,
    priceLabel: `≈ ${formatMoney(apiPaygUSD)}`,
    limitStatus: "n/a",
    verdict: "reference",
    hitDaysCount: 0,
    published: false,
  });

  // Identify cheapest paid plan with published numeric limits that fits
  const fittingPaid = rawEvaluations
    .filter((e) => e.verdict === "fits" && e.priceMonthlyUSD > 0)
    .sort((a, b) => a.priceMonthlyUSD - b.priceMonthlyUSD);

  const cheapestId = fittingPaid[0]?.planId ?? null;

  const evaluations: PlanEvaluation[] = rawEvaluations.map((ev) => {
    const verdict: PlanFitVerdictKind =
      ev.planId === cheapestId ? "cheapest_fit" : ev.verdict;
    return {
      ...ev,
      verdict,
      verdictLabel: verdictLabelFor(verdict),
    };
  });

  // Order: fitting/borderline/too_small plans first (sorted by price), then key subscription plans, then references
  const rankOrder: Record<PlanFitVerdictKind, number> = {
    cheapest_fit: 0,
    fits: 1,
    borderline: 2,
    too_small: 3,
    limit_not_published: 4,
    reference: 5,
  };

  evaluations.sort((a, b) => {
    if (rankOrder[a.verdict] !== rankOrder[b.verdict]) {
      return rankOrder[a.verdict] - rankOrder[b.verdict];
    }
    return a.priceMonthlyUSD - b.priceMonthlyUSD;
  });

  const cheapestPublishedFit =
    evaluations.find((e) => e.verdict === "cheapest_fit") ?? null;

  const { events: _omitEvents, ...profileSummary } = profile;

  return {
    generatedAt: new Date().toISOString(),
    dataVersion: dataset.version,
    dataVerifiedOn: dataset.verifiedOn,
    profile: profileSummary,
    evaluations,
    cheapestPublishedFit,
    apiPayAsYouGoMonthlyUSD: apiPaygUSD,
  };
}
