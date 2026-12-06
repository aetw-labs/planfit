import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { computeTurnApiCostUSD } from "../pricing/api-rates.js";
import type { ReadLogsOptions } from "./claude-code.js";
import { PlanfitLogFormatError, type UsageEvent } from "../types.js";
import { scanJsonlMatchingLines } from "./jsonl-scanner.js";

const CODEX_NEEDLES = [
  Buffer.from('"token_count"'),
  Buffer.from('"turn_context"'),
  Buffer.from('"session_meta"'),
  Buffer.from('"task_started"'),
] as const;

function defaultCodexSessionDirs(): string[] {
  const codexHome = process.env.CODEX_HOME?.trim();
  if (codexHome) {
    const sessionsSubdir = join(codexHome, "sessions");
    return [existsSync(sessionsSubdir) ? sessionsSubdir : codexHome];
  }
  return [join(homedir(), ".codex", "sessions")];
}

function collectJsonlFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsonlFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      out.push(fullPath);
    }
  }
  return out;
}

function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === "string" && raw.length > 0) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

function toUtcDay(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

function asNonNegInt(val: unknown): number {
  return typeof val === "number" && Number.isFinite(val) && val > 0
    ? Math.round(val)
    : 0;
}

export function readCodexUsage(options: ReadLogsOptions): UsageEvent[] {
  const dirs = options.dirs ?? defaultCodexSessionDirs();
  const files: string[] = [];
  for (const dir of dirs) {
    collectJsonlFiles(dir, files);
  }

  if (files.length === 0) {
    return [];
  }

  const events: UsageEvent[] = [];
  let sawTokenCountEvent = false;
  let sawValidTokenUsage = false;

  for (const filePath of files) {
    try {
      const st = statSync(filePath);
      if (st.mtimeMs < options.sinceMs - 60_000) {
        continue;
      }
    } catch {
      continue;
    }

    const sessionFallback = basename(filePath, ".jsonl");
    let currentSessionId = sessionFallback;
    let currentModel = "gpt-6.2-sol";
    let prevCumulativeTotalTokens = -1;
    // A task_started event follows each user message, except in subagent threads
    // (such as automatic reviews), which the user never typed into.
    let isSubagent = false;
    let pendingUserMessage = true;

    scanJsonlMatchingLines(filePath, CODEX_NEEDLES, (line) => {
      let row: Record<string, unknown>;
      try {
        row = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }

      const rowType = row.type;
      const payload =
        row.payload && typeof row.payload === "object"
          ? (row.payload as Record<string, unknown>)
          : undefined;

      if (rowType === "session_meta" && payload) {
        isSubagent =
          typeof payload.source === "object" && payload.source !== null;
        if (typeof payload.id === "string" && payload.id.length > 0) {
          currentSessionId = payload.id;
        }
        if (typeof payload.model === "string" && payload.model.length > 0) {
          currentModel = payload.model;
        }
        return;
      }

      if (rowType === "turn_context" && payload) {
        if (typeof payload.model === "string" && payload.model.length > 0) {
          currentModel = payload.model;
        }
        return;
      }

      if (rowType === "event_msg" && payload?.type === "task_started") {
        pendingUserMessage = true;
        return;
      }

      const isTokenCount =
        rowType === "token_count" ||
        (rowType === "event_msg" && payload?.type === "token_count");
      if (!isTokenCount) return;

      sawTokenCountEvent = true;

      const info =
        payload?.info && typeof payload.info === "object"
          ? (payload.info as Record<string, unknown>)
          : payload ?? row;

      const lastUsage =
        info.last_token_usage && typeof info.last_token_usage === "object"
          ? (info.last_token_usage as Record<string, unknown>)
          : undefined;
      const totalUsage =
        info.total_token_usage && typeof info.total_token_usage === "object"
          ? (info.total_token_usage as Record<string, unknown>)
          : undefined;

      if (!lastUsage && !totalUsage) {
        return;
      }

      sawValidTokenUsage = true;

      if (totalUsage && typeof totalUsage.total_tokens === "number") {
        const cumTotal = asNonNegInt(totalUsage.total_tokens);
        if (cumTotal === 0 || cumTotal === prevCumulativeTotalTokens) {
          return;
        }
        prevCumulativeTotalTokens = cumTotal;
      }

      if (!lastUsage) return;

      const timestampMs = parseTimestampMs(row.timestamp ?? payload?.timestamp);
      if (timestampMs === null) return;
      if (timestampMs < options.sinceMs || timestampMs > options.untilMs) {
        return;
      }

      const rawInput = asNonNegInt(lastUsage.input_tokens);
      const cachedInput = asNonNegInt(
        lastUsage.cached_input_tokens ?? lastUsage.cache_read_input_tokens
      );
      const outputTokens = asNonNegInt(lastUsage.output_tokens);
      const reasoningOutputTokens = asNonNegInt(
        lastUsage.reasoning_output_tokens
      );

      const cacheCreationTokens = Math.min(
        Math.max(0, rawInput - cachedInput),
        asNonNegInt(lastUsage.cache_write_input_tokens)
      );
      const uncachedInput = Math.max(
        0,
        rawInput - cachedInput - cacheCreationTokens
      );
      const cacheReadTokens = Math.min(rawInput, cachedInput);

      if (rawInput === 0 && outputTokens === 0) {
        return;
      }

      const model =
        typeof info.model === "string" && info.model.length > 0
          ? info.model
          : typeof row.model === "string" && row.model.length > 0
            ? row.model
            : currentModel;

      const { family, costUSD } = computeTurnApiCostUSD(model, "gpt", {
        inputTokens: uncachedInput,
        cacheCreationTokens,
        cacheReadTokens,
        outputTokens,
      });

      const startsUserMessage = pendingUserMessage && !isSubagent;
      pendingUserMessage = false;

      events.push({
        agent: "codex",
        sessionId: currentSessionId,
        timestampMs,
        day: toUtcDay(timestampMs),
        model,
        modelFamily: family,
        inputTokens: uncachedInput,
        cacheCreationTokens,
        cacheReadTokens,
        outputTokens,
        reasoningOutputTokens,
        apiCostUSD: costUSD,
        startsUserMessage,
      });
    });
  }

  if (sawTokenCountEvent && !sawValidTokenUsage) {
    throw new PlanfitLogFormatError(
      "codex",
      dirs[0] ?? "~/.codex/sessions",
      "token_count events found without recognizable last_token_usage fields"
    );
  }

  return events.sort((a, b) => a.timestampMs - b.timestampMs);
}
