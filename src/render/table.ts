import type { SimulationReport } from "../simulate.js";
import type { AgentSummary } from "../types.js";

export function formatTokensCompact(tokens: number): string {
  if (tokens >= 1_000_000_000) {
    return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  }
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}K`;
  }
  return `${tokens}`;
}

function formatDateRange(sinceIso: string, untilIso: string): string {
  const fmt = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  };
  return `${fmt(sinceIso)} – ${fmt(untilIso)}`;
}

function formatAgentLine(label: string, summary: AgentSummary): string {
  const padded = label.padEnd(12, " ");
  if (summary.sessions === 0 && summary.turns === 0) {
    return `${padded} 0 sessions · no local logs in window`;
  }
  const cachedTotal = summary.cacheReadTokens + summary.cacheCreationTokens;
  return `${padded} ${summary.sessions} sessions · ${summary.userMessages} messages · ${formatTokensCompact(summary.totalInputTokens)} input (${formatTokensCompact(cachedTotal)} cached) · ${formatTokensCompact(summary.outputTokens)} output`;
}

function padRight(str: string, width: number): string {
  if (str.length >= width) return str.slice(0, width - 1) + "…";
  return str.padEnd(width, " ");
}

export function renderTerminalTable(
  report: SimulationReport,
  options: { showAll?: boolean } = {}
): string {
  const lines: string[] = [];
  const { profile, evaluations, cheapestPublishedFit, apiPayAsYouGoMonthlyUSD } =
    report;

  lines.push(
    `planfit — last ${profile.days} days (${formatDateRange(profile.sinceIso, profile.untilIso)})`
  );
  lines.push(formatAgentLine("Claude Code:", profile.byAgent["claude-code"]));
  lines.push(formatAgentLine("Codex:", profile.byAgent.codex));
  lines.push("");

  if (profile.totals.turns === 0) {
    lines.push(
      "No Claude Code or Codex usage found in local logs for this period."
    );
    lines.push(
      `Data: coding-plans v${report.dataVersion} (verified ${report.dataVerifiedOn})`
    );
    return lines.join("\n");
  }

  // Default view shows all published-limit plans + flagship Claude/Codex/Cursor/GLM/Windsurf tiers + API reference; --all shows every single tier.
  const flagshipTools = new Set([
    "claude-code",
    "codex",
    "cursor",
    "glm-coding-plan",
    "github-copilot",
    "windsurf",
    "api-direct",
  ]);
  const rows = options.showAll
    ? evaluations
    : evaluations.filter(
        (e) =>
          e.published ||
          e.verdict !== "limit_not_published" ||
          flagshipTools.has(e.toolId)
      );

  const colPlan = 29;
  const colPrice = 11;
  const colLimit = 54;

  if (report.annualPricing) {
    lines.push("Prices reflect annual billing where available, shown per month.");
  }
  lines.push(
    `${padRight("Plan", colPlan)} ${padRight("Price/mo", colPrice)} ${padRight("Would you hit the limit?", colLimit)} Verdict`
  );
  lines.push("-".repeat(colPlan + colPrice + colLimit + 18));

  for (const row of rows) {
    lines.push(
      `${padRight(row.displayName, colPlan)} ${padRight(row.priceLabel, colPrice)} ${padRight(row.limitStatus, colLimit)} ${row.verdictLabel}`
    );
  }

  lines.push("");
  if (cheapestPublishedFit) {
    lines.push(
      `Cheapest plan with published limits that fits: ${cheapestPublishedFit.displayName} (${cheapestPublishedFit.priceLabel}/mo).`
    );
  } else {
    lines.push(
      "Cheapest plan with published limits that fits: none (usage exceeds all published monthly/rolling caps)."
    );
  }
  lines.push(
    `API pay-as-you-go equivalent: ≈ $${apiPayAsYouGoMonthlyUSD.toFixed(2)}/mo · Data: coding-plans v${report.dataVersion} (verified ${report.dataVerifiedOn})`
  );
  lines.push(
    "Checks usage allowances only. Confirm the plan includes the models you use."
  );
  if (!options.showAll && rows.length < evaluations.length) {
    lines.push(
      `Showing ${rows.length} of ${evaluations.length} plans (pass --all to list every vendor tier).`
    );
  }

  return lines.join("\n");
}
