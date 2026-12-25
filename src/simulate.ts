import type {
  CodingPlansDataset,
  FlattenedCodingPlan,
  LimitWindow,
} from "coding-plans";
import { glmCreditsFor } from "./pricing/glm-credits.js";
import {
  computeCreditBreaches,
  computeMonthlyUsdCapBreaches,
  computeRollingTurnBreaches,
  type UsageProfile,
} from "./usage/windows.js";

export type PlanFitVerdictKind =
  | "cheapest_fit"
  | "fits"
  | "likely_fits"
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
  annualPricing?: boolean;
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

  const base = {
    planId: plan.id,
    toolId: plan.toolId,
    toolName: plan.toolName,
    planName: plan.plan,
    displayName,
    priceMonthlyUSD: plan.priceMonthlyUSD,
    priceLabel,
  };

  // 2. Message estimates (Codex Plus: 17-180 messages / 5h). Vendors count
  // messages the user sends, not model calls. The range is the vendor's own
  // estimate and a separate weekly cap is unpublished, so this is never a firm fit.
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
    const messages = profile.events.filter((e) => e.startsUserMessage);
    const strict = computeRollingTurnBreaches(messages, hours, minCap);
    const generous = computeRollingTurnBreaches(messages, hours, maxCap);
    const detail = `peak ${strict.peakCount} msgs/${hours}h, est. ${minCap}–${maxCap}`;

    if (strict.breachDays.length === 0) {
      return {
        ...base,
        limitStatus: `unlikely (${detail})`,
        verdict: "likely_fits",
        hitDaysCount: 0,
        published: true,
      };
    }
    const tooSmall = generous.breachDays.length > 0;
    const hitDaysCount = (tooSmall ? generous : strict).breachDays.length;
    return {
      ...base,
      limitStatus: `${tooSmall ? "on" : "up to"} ${hitDaysCount} of ${profile.days} days (${detail})`,
      verdict: tooSmall ? "too_small" : "borderline",
      hitDaysCount,
      published: true,
    };
  }

  // 3. GLM credits: Z.ai publishes the token-to-credit formula.
  const creditCap = (kind: LimitWindow["kind"]) =>
    plan.limits.windows.find((w) => w.kind === kind && w.unit === "credits");
  const rollingCap = creditCap("rolling");
  const weeklyCap = creditCap("weekly");
  if (
    plan.toolId === "glm-coding-plan" &&
    typeof rollingCap?.amount === "number" &&
    typeof weeklyCap?.amount === "number"
  ) {
    const { hitDays, peakRolling, peakWeekly } = computeCreditBreaches(
      profile.events,
      glmCreditsFor,
      {
        hours: rollingCap.hours ?? 5,
        rolling: rollingCap.amount,
        weekly: weeklyCap.amount,
      },
      sinceMs
    );
    const peakPct = Math.round(
      Math.max(peakRolling / rollingCap.amount, peakWeekly / weeklyCap.amount) *
        100
    );
    const fits = hitDays.length === 0;
    return {
      ...base,
      limitStatus: `${fits ? "never" : `on ${hitDays.length} of ${profile.days} days`} (peak ${peakPct}%, on GLM-5.4)`,
      verdict: fits ? "fits" : "too_small",
      hitDaysCount: hitDays.length,
      published: true,
    };
  }

  // 4. Credits without a published token conversion (Qwen).
  if (plan.limits.windows.some((w) => w.unit === "credits")) {
    return {
      ...base,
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
    case "likely_fits":
      return "✅ likely fits";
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
  sinceMs: number,
  options: { annual?: boolean } = {}
): SimulationReport {
  const rawEvaluations: Array<Omit<PlanEvaluation, "verdictLabel">> = [];

  for (const source of dataset.plans) {
    const plan = options.annual
      ? {
          ...source,
          priceMonthlyUSD: source.priceMonthlyAnnualUSD ?? source.priceMonthlyUSD,
        }
      : source;
    const isPayg = plan.limits.windows.some((w) => w.kind === "pay-as-you-go");
    if (isPayg) {
      const monthScale = 30 / Math.max(1, profile.days);
      const estMonthly =
        plan.toolId === "deepseek"
          ? ((profile.totals.uncachedInputTokens + profile.totals.cacheCreationTokens) /
              1_000_000 *
              0.3 +
              (profile.totals.cacheReadTokens / 1_000_000) * 0.006 +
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
    likely_fits: 2,
    borderline: 3,
    too_small: 4,
    limit_not_published: 5,
    reference: 6,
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
    ...(options.annual && { annualPricing: true }),
    dataVersion: dataset.version,
    dataVerifiedOn: dataset.verifiedOn,
    profile: profileSummary,
    evaluations,
    cheapestPublishedFit,
    apiPayAsYouGoMonthlyUSD: apiPaygUSD,
  };
}
