# planfit

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

`npx planfit` reads your real Claude Code and Codex usage from your own machine, replays the last 30 days against AI coding plans, and tells you the cheapest plan with published limits that would not have run out.

```bash
npx planfit
```

```text
planfit — last 30 days (Nov 6 – Dec 6)
Claude Code: 48 sessions · 214 messages · 73.3M input (73.3M cached) · 1.0M output
Codex:       19 sessions · 86 messages · 28.0M input (24.6M cached) · 332.3K output

Plan                          Price/mo    Would you hit the limit?                               Verdict
----------------------------------------------------------------------------------------------------------------
GLM Coding Plan Lite          $18         never (peak 34%, on GLM-5.4)                           ✅ cheapest fit
GitHub Copilot Pro+           $39         never (58% of $70 pool)                                ✅ fits
Codex Plus                    $20         up to 1 of 30 days (peak 24 msgs/5h, est. 17–180)      ⚠️ borderline
GitHub Copilot Pro            $10         on 16 of 30 days (273% of $15 pool)                    ⚠️ too small
Claude Code Pro               $20         limit not published                                    — not published
API pay-as-you-go             ≈ $40.88    n/a                                                    reference

Cheapest plan with published limits that fits: GLM Coding Plan Lite ($18/mo).
API pay-as-you-go equivalent: ≈ $40.88/mo · Data: coding-plans v2026.12.6 (verified 2026-12-06)
```

<sub>Output from generated sample logs, with some rows removed.</sub>

**Privacy:** 100% read-only and offline by default. `planfit` reads the logs in `~/.claude/projects` and `~/.codex/sessions` on your machine and keeps only token counts, model names, session IDs and timestamps. It never uploads logs, and prompt text and file names never appear in its output (including `--card` images).

---

## Commands & Flags

```bash
npx planfit                  # Replay the last 30 days (offline, bundled coding-plans data)
npx planfit --days 7         # Replay the last 7 days (supports any 1–365 day window)
npx planfit --days 90        # Replay the last 90 days
npx planfit --all            # Show every tier across all 11 vendors in coding-plans
npx planfit --annual         # Rank by the monthly equivalent of annual billing when available
npx planfit --card           # Save a 1200x630 shareable PNG summary to ./planfit-card.png
npx planfit --json           # Print machine-readable JSON (schema below)
npx planfit --refresh        # Fetch the latest plans.json from github.com/aetw-labs/coding-plans
```

`--annual` uses each plan's effective monthly price for an annual subscription. Plans without an annual price keep their monthly price. Usage limits and pay-as-you-go estimates stay the same.

Environment variables respected automatically:
- `CLAUDE_CONFIG_DIR` (supports comma-separated paths; defaults to `~/.claude/projects`)
- `CODEX_HOME` (defaults to `~/.codex`)

---

## Why Some Plans Say `limit not published`

Several vendors (including Anthropic on Claude Pro/Max/Ultra, Cursor, Windsurf, and Google Antigravity) enforce rolling 5-hour or weekly usage caps without publishing numeric token thresholds.

Rather than invent guesses, `planfit`:
1. Simulates limits only where a vendor publishes numbers (via [`coding-plans`](https://github.com/aetw-labs/coding-plans)).
2. Marks unpublished caps as `limit not published`.
3. Estimates your **API pay-as-you-go monthly equivalent (`≈ $X/mo`)** from uncached input, cache write, cache read, and output token counts, so you can compare a subscription with the list price of the same tokens.

## How Each Limit Is Checked

| Plan | Method |
|---|---|
| GitHub Copilot | Your usage at API list prices against the monthly credit pool. |
| GLM Coding Plan | Your tokens converted with [Z.ai's credit formula](https://docs.z.ai/devpack/overview) at GLM-5.4 rates, against the 5-hour and weekly allowances. |
| Codex Plus | Messages you sent in any 5 hours against OpenAI's estimated range for GPT-6.2 Sol. OpenAI says these are not fixed limits, and weekly limits may also apply, so the best verdict is `likely fits`. |

Things to know:
- `planfit` checks allowances only. It assumes the same token counts on every plan and does not check that a plan includes the models you use.
- Claude Code and Codex usage are added together, as if you moved all of it to one plan.
- API prices are list prices. Long-context surcharges and batch discounts are not included.

---

## `--json` Output Schema

```ts
interface SimulationReport {
  annualPricing?: boolean;         // true when --annual is passed
  generatedAt: string;              // ISO-8601 timestamp
  dataVersion: string;              // coding-plans calendar version, e.g. "2026.12.6"
  dataVerifiedOn: string;           // Oldest verifiedOn date across vendors, e.g. "2026-12-06"
  apiPayAsYouGoMonthlyUSD: number;  // 30-day normalized direct API cost in USD
  cheapestPublishedFit: PlanEvaluation | null;
  profile: {
    days: number;
    sinceIso: string;
    untilIso: string;
    activeDays: number;
    peakRolling5hTurns: number;
    peakWeeklyTurns: number;
    byAgent: Record<"claude-code" | "codex", AgentSummary>;
    totals: {
      sessions: number;
      userMessages: number;         // Messages you sent
      turns: number;                // Model calls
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
  };
  evaluations: Array<{
    planId: string;
    toolId: string;
    toolName: string;
    planName: string;
    displayName: string;
    priceMonthlyUSD: number;
    priceLabel: string;
    limitStatus: string;
    verdict:
      | "cheapest_fit"
      | "fits"
      | "likely_fits"
      | "borderline"
      | "too_small"
      | "limit_not_published"
      | "reference";
    verdictLabel: string;
    hitDaysCount: number;
    published: boolean;
  }>;
}
```

---

## Programmatic Usage (`planfit/readers`)

Other tools can reuse `planfit`'s isolated log readers directly:

```ts
import { readClaudeCodeUsage, readCodexUsage } from "planfit/readers";

const untilMs = Date.now();
const sinceMs = untilMs - 30 * 24 * 3600 * 1000;
const events = [
  ...readClaudeCodeUsage({ sinceMs, untilMs }),
  ...readCodexUsage({ sinceMs, untilMs }),
];
```

---

## Contributing

Found a new agent log format, a missing model price, or want to add a reader for Cursor or Gemini CLI / `agy`? See [CONTRIBUTING.md](CONTRIBUTING.md) and check the [`good first issue`](https://github.com/aetw-labs/planfit/labels/good%20first%20issue) list.

---

Made by AI Eating The World (https://www.aieatingtheworld.com)
