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

  it("parses CLI flags cleanly", () => {
    const opts = parseCliArgs(["--days", "7", "--json", "--card", "out.png"]);
    expect(opts.days).toBe(7);
    expect(opts.json).toBe(true);
    expect(opts.cardPath).toBe("out.png");
  });
});
