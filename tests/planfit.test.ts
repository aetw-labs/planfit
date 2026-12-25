import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dataset } from "coding-plans";
import {
  PlanfitLogFormatError,
  buildUsageProfile,
  readClaudeCodeUsage,
  readCodexUsage,
  renderTerminalTable,
  renderUsageCardPng,
  simulatePlans,
} from "../src/index.js";
import { parseCliArgs } from "../src/cli.js";
import {
  computeTurnApiCostUSD,
  resolveModelRate,
} from "../src/pricing/api-rates.js";
import type { UsageEvent } from "../src/types.js";

const fixturesDir = fileURLToPath(new URL("./fixtures", import.meta.url));
const sinceMs = Date.parse("2026-11-15T00:00:00.000Z");
const untilMs = Date.parse("2026-12-06T23:59:59.000Z");

describe("Claude Code log reader", () => {
  it("deduplicates streamed turns by message.id:requestId and ignores <synthetic>", () => {
    const events = readClaudeCodeUsage({
      sinceMs,
      untilMs,
      dirs: [join(fixturesDir, "claude-code")],
    });

    expect(events).toHaveLength(2);
    expect(events[0].outputTokens).toBe(400);
    expect(events[0].inputTokens).toBe(1200);
    expect(events[0].cacheCreationTokens).toBe(8000);
    expect(events[0].cacheReadTokens).toBe(40000);
    expect(events[1].outputTokens).toBe(600);
  });

  it("throws friendly PlanfitLogFormatError on unrecognized assistant log format", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "planfit-bad-cc-"));
    try {
      writeFileSync(
        join(tempDir, "broken.jsonl"),
        JSON.stringify({
          type: "assistant",
          timestamp: "2026-12-05T00:00:00Z",
          message: { role: "assistant", usage: { unknown_field_v99: 42 } },
        }) + "\n"
      );
      expect(() =>
        readClaudeCodeUsage({ sinceMs, untilMs, dirs: [tempDir] })
      ).toThrow(PlanfitLogFormatError);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Codex log reader", () => {
  it("sums last_token_usage, skips static cumulative snapshots, and separates cached subset", () => {
    const events = readCodexUsage({
      sinceMs,
      untilMs,
      dirs: [join(fixturesDir, "codex")],
    });

    expect(events).toHaveLength(2);
    // Turn 1: 15,000 input (12,000 cached -> 3,000 uncached)
    expect(events[0].inputTokens).toBe(3000);
    expect(events[0].cacheReadTokens).toBe(12000);
    expect(events[0].outputTokens).toBe(500);
    expect(events[0].reasoningOutputTokens).toBe(200);
    // Turn 2 switched model to gpt-6-luna
    expect(events[1].model).toBe("gpt-6-luna");
    expect(events[1].inputTokens).toBe(2000);
    expect(events[1].cacheReadTokens).toBe(8000);
    expect(events[1].outputTokens).toBe(300);
  });
});

function makeEvent(timestampMs: number, startsUserMessage: boolean): UsageEvent {
  return {
    agent: "codex",
    sessionId: "s",
    timestampMs,
    day: new Date(timestampMs).toISOString().slice(0, 10),
    model: "gpt-6.2-sol",
    modelFamily: "gpt",
    inputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 1,
    reasoningOutputTokens: 0,
    apiCostUSD: 0,
    startsUserMessage,
  };
}

describe("User message detection", () => {
  it("ignores tool results, meta rows and subagent rows in Claude Code logs", () => {
    const dir = mkdtempSync(join(tmpdir(), "planfit-msgs-"));
    const ts = "2026-12-05T00:00:00Z";
    const user = (extra: object, content: unknown = "hi") => ({
      type: "user",
      timestamp: ts,
      message: { role: "user", content },
      ...extra,
    });
    const reply = (id: string) => ({
      type: "assistant",
      timestamp: ts,
      requestId: id,
      message: {
        id,
        role: "assistant",
        model: "claude-opus-5-5",
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    });
    const rows = [
      user({ origin: { kind: "human" } }),
      reply("a"),
      user({}, [{ type: "tool_result", content: "ok" }]),
      reply("b"),
      user({ isMeta: true }),
      reply("c"),
      user({ origin: { kind: "task-notification" } }),
      reply("d"),
      user({ isSidechain: true }),
      reply("e"),
      user({}, "older log without an origin field"),
      reply("f"),
    ];
    try {
      writeFileSync(
        join(dir, "s.jsonl"),
        rows.map((r) => JSON.stringify(r)).join("\n") + "\n"
      );
      const events = readClaudeCodeUsage({ sinceMs, untilMs, dirs: [dir] });
      expect(events.map((e) => e.startsUserMessage)).toEqual([
        true,
        false,
        false,
        false,
        false,
        true,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ignores Codex subagent threads such as automatic reviews", () => {
    const dir = mkdtempSync(join(tmpdir(), "planfit-codex-"));
    const ts = "2026-12-05T00:00:00Z";
    const session = (id: string, source: unknown) =>
      [
        { type: "session_meta", timestamp: ts, payload: { id, source } },
        { type: "event_msg", timestamp: ts, payload: { type: "task_started" } },
        {
          type: "event_msg",
          timestamp: ts,
          payload: {
            type: "token_count",
            info: {
              last_token_usage: { input_tokens: 10, output_tokens: 1 },
              total_token_usage: { total_tokens: 11 },
            },
          },
        },
      ]
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n";
    try {
      writeFileSync(join(dir, "rollout-1.jsonl"), session("typed", "cli"));
      writeFileSync(
        join(dir, "rollout-2.jsonl"),
        session("review", { subagent: "review" })
      );
      const events = readCodexUsage({ sinceMs, untilMs, dirs: [dir] });
      expect(events).toHaveLength(2);
      expect(
        events.filter((e) => e.startsUserMessage).map((e) => e.sessionId)
      ).toEqual(["typed"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("API rates", () => {
  it.each([
    ["claude-fable-5-2", 8, 0.2, 40],
    ["claude-opus-5-5", 4, 0.2, 20],
    ["claude-opus-5", 5, 0.5, 25],
    ["claude-opus-4-8", 5, 0.5, 25],
    ["claude-opus-4-1-20250805", 15, 1.5, 75],
    ["claude-sonnet-5-5", 2, 0.1, 10],
    ["claude-haiku-4-5-20251001", 1, 0.1, 5],
    ["gpt-6.2-astra", 8, 0.4, 40],
    ["gpt-6.2-sol", 2, 0.1, 10],
    ["glm-5.4", 1.4, 0.26, 4.4],
  ])("prices %s", (model, input, cacheRead, output) => {
    const rate = resolveModelRate(model, "claude");
    expect(rate.inputPerMTok).toBe(input);
    expect(rate.cacheReadPerMTok).toBe(cacheRead);
    expect(rate.outputPerMTok).toBe(output);
  });

  it("charges 1-hour cache writes at 2x input", () => {
    const { costUSD } = computeTurnApiCostUSD("claude-opus-5-5", "claude", {
      inputTokens: 0,
      cacheCreationTokens: 2_000_000,
      cacheCreation1hTokens: 1_000_000,
      cacheReadTokens: 0,
      outputTokens: 0,
    });
    expect(costUSD).toBeCloseTo(5 + 8);
  });
});

describe("Simulator, terminal table, and offline PNG card", () => {
  it("replays usage against coding-plans and generates table + 1200x630 PNG card", async () => {
    const cc = readClaudeCodeUsage({
      sinceMs,
      untilMs,
      dirs: [join(fixturesDir, "claude-code")],
    });
    const cx = readCodexUsage({
      sinceMs,
      untilMs,
      dirs: [join(fixturesDir, "codex")],
    });

    const profile = buildUsageProfile([...cc, ...cx], {
      days: 30,
      sinceMs,
      untilMs,
    });
    expect(profile.totals.sessions).toBe(2);
    expect(profile.totals.turns).toBe(4);
    // Claude total input: (1200+8000+40000) + (2000+50000) = 101,200; Codex total input: 15,000 + 10,000 = 25,000 -> 126,200
    expect(profile.totals.totalInputTokens).toBe(126200);
    expect(profile.totals.outputTokens).toBe(1800);

    const report = simulatePlans(dataset, profile, sinceMs);
    expect(report.cheapestPublishedFit?.planId).toBe("github-copilot-pro");

    const table = renderTerminalTable(report);
    expect(table).toContain("GitHub Copilot Pro");
    expect(table).toContain("coding-plans v");
    expect(table).toContain("limit not published");

    const png = await renderUsageCardPng(report);
    // Verify PNG magic signature (89 50 4E 47) and IHDR 1200x630 dimensions
    expect(png.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });

  it("counts messages the user sent, not model calls, against Codex Plus", () => {
    const at = Date.parse("2026-12-01T10:00:00.000Z");
    const codexPlus = (messages: number, callsPerMessage: number) => {
      const events = Array.from(
        { length: messages * callsPerMessage },
        (_, i) => makeEvent(at + i * 1000, i % callsPerMessage === 0)
      );
      const profile = buildUsageProfile(events, { days: 30, sinceMs, untilMs });
      return simulatePlans(dataset, profile, sinceMs).evaluations.find(
        (e) => e.planId === "codex-plus"
      );
    };
    // 10 messages that trigger 300 model calls stay under the 17-180 estimate.
    expect(codexPlus(10, 30)?.verdict).toBe("likely_fits");
    expect(codexPlus(30, 2)?.verdict).toBe("borderline");
    expect(codexPlus(200, 1)?.verdict).toBe("too_small");
  });

  it("simulates GLM rolling and weekly credits", () => {
    const at = Date.parse("2026-12-01T12:00:00.000Z");
    const heavy = { ...makeEvent(at, true), outputTokens: 3_000_000 };
    const profile = buildUsageProfile([heavy], { days: 30, sinceMs, untilMs });
    const glm = simulatePlans(dataset, profile, sinceMs).evaluations.filter(
      (e) => e.toolId === "glm-coding-plan"
    );
    // 3M output x 16 / 10,000, halved off-peak = 2,400 credits: over Lite's 2,000.
    expect(glm.find((e) => e.planName === "Lite")?.verdict).toBe("too_small");
    expect(glm.find((e) => e.planName === "Pro")?.verdict).toBe("fits");
  });

  it("ranks by effective monthly price when annual billing is requested", () => {
    const event = { ...makeEvent(sinceMs, true), apiCostUSD: 1.25 };
    const profile = buildUsageProfile([event], {
      days: 30,
      sinceMs,
      untilMs,
    });
    const plan = dataset.plans.find((p) => p.id === "github-copilot-pro")!;
    const plans = [
      { ...plan, id: "monthly", priceMonthlyUSD: 10, priceMonthlyAnnualUSD: null },
      { ...plan, id: "discounted", priceMonthlyUSD: 12, priceMonthlyAnnualUSD: 8.5 },
    ];
    const data = { ...dataset, plans };
    const annual = simulatePlans(data, profile, sinceMs, { annual: true });

    expect(annual.cheapestPublishedFit).toMatchObject({
      planId: "discounted",
      priceMonthlyUSD: 8.5,
      priceLabel: "$8.50",
    });
    expect(annual.evaluations.find((e) => e.planId === "monthly")?.priceMonthlyUSD).toBe(10);
    expect(renderTerminalTable(annual)).toContain("annual billing");
    const monthly = simulatePlans(data, profile, sinceMs);
    expect(monthly.cheapestPublishedFit?.planId).toBe("monthly");
    expect(monthly).not.toHaveProperty("annualPricing");
    expect(monthly.apiPayAsYouGoMonthlyUSD).toBe(1.25);
    expect(annual.apiPayAsYouGoMonthlyUSD).toBe(1.25);
  });

  it("parses CLI flags cleanly", () => {
    expect(parseCliArgs([]).annual).toBe(false);
    expect(parseCliArgs(["--annual"]).annual).toBe(true);
    const opts = parseCliArgs(["--days", "7", "--json", "--card", "out.png"]);
    expect(opts.days).toBe(7);
    expect(opts.json).toBe(true);
    expect(opts.cardPath).toBe("out.png");
  });
});
