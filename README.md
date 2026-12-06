# planfit

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

`npx planfit` reads your real Claude Code and Codex usage from your own machine, replays the last 30 days against every AI coding plan, and tells you the cheapest plan that would not have run out.

```bash
npx planfit
```

```text
planfit — last 30 days (Nov 6 – Dec 6)
Claude Code: 48 sessions · 42.1M input (39.4M cached) · 0.8M output
Codex:       19 sessions · 11.6M input (10.2M cached) · 0.3M output

Plan                          Price/mo    Would you hit the limit?                       Verdict
----------------------------------------------------------------------------------------------------------
GitHub Copilot Pro+           $39         never (58% of $70 pool)                        ✅ cheapest fit
GitHub Copilot Max            $100        never (20% of $200 pool)                       ✅ fits
Codex Plus                    $20         on 4 days if 17/5h cap (peak 29; range 17–180) ⚠️ borderline
GitHub Copilot Pro            $10         on 14 of 30 days (271% of $15 pool)            ⚠️ too small
Claude Code Pro               $20         limit not published                            — not published
Claude Code Max               $100        limit not published                            — not published
API pay-as-you-go             ≈ $40.65    n/a                                            reference

Cheapest plan with published limits that fits: GitHub Copilot Pro+ ($39/mo).
API pay-as-you-go equivalent: ≈ $40.65/mo · Data: coding-plans v2026.12.6 (verified 2026-12-06)
```

**Privacy:** 100% read-only and offline by default. `planfit` reads only token counts and timestamps from `~/.claude/projects` and `~/.codex/sessions`—it never uploads logs and never reads or writes prompt text or file names (even on `--card` share images).

---

## Commands & Flags

```bash
npx planfit                  # Replay the last 30 days (offline, bundled coding-plans data)
npx planfit --days 7         # Replay the last 7 days (supports any 1–365 day window)
npx planfit --days 90        # Replay the last 90 days
npx planfit --all            # Show every tier across all 11 vendors in coding-plans
npx planfit --card           # Save a 1200x630 shareable PNG summary to ./planfit-card.png
npx planfit --json           # Print machine-readable JSON (schema below)
npx planfit --refresh        # Fetch the latest plans.json from github.com/aetw-labs/coding-plans
```

Environment variables respected automatically:
- `CLAUDE_CONFIG_DIR` (supports comma-separated paths; defaults to `~/.claude/projects`)
- `CODEX_HOME` (defaults to `~/.codex`)

---

## Why Some Plans Say `limit not published`

Several vendors (including Anthropic on Claude Pro/Max/Ultra, Cursor, Windsurf, and Google Antigravity) enforce rolling 5-hour or weekly usage caps without publishing numeric token thresholds.

Rather than invent guesses, `planfit`:
1. Simulates exact rolling/monthly limits wherever a vendor publishes numbers (via [`coding-plans`](https://github.com/aetw-labs/coding-plans)).
2. Marks unpublished caps honestly as `limit not published`.
3. Computes your **exact API pay-as-you-go monthly equivalent (`≈ $X/mo`)** from per-turn uncached input, cache write, cache read, and output token counts—so you can immediately compare a $20, $100, or $200 subscription against your raw token value.

---

## `--json` Output Schema

```ts
interface SimulationReport {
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
