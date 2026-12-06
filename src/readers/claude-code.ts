import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { computeTurnApiCostUSD } from "../pricing/api-rates.js";
import { PlanfitLogFormatError, type UsageEvent } from "../types.js";
import { scanJsonlMatchingLines } from "./jsonl-scanner.js";

export interface ReadLogsOptions {
  sinceMs: number;
  untilMs: number;
  /** Override directories (used by tests); defaults to CLAUDE_CONFIG_DIR or ~/.claude/projects */
  dirs?: string[];
}

const NEEDLE_USAGE = Buffer.from('"usage"');
const NEEDLE_ASSISTANT = Buffer.from('"assistant"');
const NEEDLE_USER = Buffer.from('"type":"user"');
const CLAUDE_NEEDLES = [NEEDLE_USAGE, NEEDLE_ASSISTANT, NEEDLE_USER] as const;

/** True for messages a person typed, not tool results, hooks or subagent prompts. */
function isUserMessage(row: Record<string, unknown>): boolean {
  if (row.type !== "user") return false;
  if (row.isSidechain || row.isMeta || row.isCompactSummary) return false;
  const origin = row.origin as { kind?: unknown } | undefined;
  if (origin && typeof origin === "object") return origin.kind === "human";
  // Logs without an origin field: skip tool results and <command-...> wrappers.
  const content = (row.message as { content?: unknown } | undefined)?.content;
  if (typeof content === "string") return !content.startsWith("<");
  return (
    Array.isArray(content) &&
    !content.some((b: { type?: unknown }) => b?.type === "tool_result")
  );
}

function defaultClaudeProjectDirs(): string[] {
  const envVal = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (envVal) {
    return envVal
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((dir) => {
        const projectsSubdir = join(dir, "projects");
        return existsSync(projectsSubdir) ? projectsSubdir : dir;
      });
  }
  const candidates = [
    join(homedir(), ".claude", "projects"),
    join(homedir(), ".config", "claude", "projects"),
  ];
  const existing = candidates.filter((dir) => existsSync(dir));
  return existing.length > 0 ? existing : [candidates[0]];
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

export function readClaudeCodeUsage(options: ReadLogsOptions): UsageEvent[] {
  const dirs = options.dirs ?? defaultClaudeProjectDirs();
  const files: string[] = [];
  for (const dir of dirs) {
    collectJsonlFiles(dir, files);
  }

  if (files.length === 0) {
    return [];
  }

  const deduped = new Map<string, UsageEvent>();
  const unkeyedEvents: UsageEvent[] = [];
  let sawAssistantLine = false;
  let sawValidUsage = false;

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
    let pendingUserMessage = false;

    scanJsonlMatchingLines(filePath, CLAUDE_NEEDLES, (line) => {
      // Tool results are the bulk of the log and never carry usage: skip parsing.
      if (line.includes('"type":"tool_result"')) return;

      let row: Record<string, unknown>;
      try {
        row = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }

      const rowType = row.type;
      if (rowType === "user") {
        if (isUserMessage(row)) pendingUserMessage = true;
        return;
      }
      const message =
        row.message && typeof row.message === "object"
          ? (row.message as Record<string, unknown>)
          : undefined;

      if (rowType === "assistant" || message?.role === "assistant") {
        sawAssistantLine = true;
      }

      const usage =
        message?.usage && typeof message.usage === "object"
          ? (message.usage as Record<string, unknown>)
          : undefined;
      if (!usage) return;

      const model =
        typeof message?.model === "string" && message.model.length > 0
          ? message.model
          : typeof row.model === "string" && row.model.length > 0
            ? row.model
            : "claude-sonnet";

      if (model === "<synthetic>") return;

      const hasTokenField =
        "input_tokens" in usage ||
        "output_tokens" in usage ||
        "cache_read_input_tokens" in usage ||
        "cache_creation_input_tokens" in usage;

      if (!hasTokenField) return;
      sawValidUsage = true;

      const timestampMs = parseTimestampMs(row.timestamp ?? message?.timestamp);
      if (timestampMs === null) return;
      if (timestampMs < options.sinceMs || timestampMs > options.untilMs) {
        return;
      }

      const inputTokens = asNonNegInt(usage.input_tokens);
      const cacheCreationTokens = asNonNegInt(usage.cache_creation_input_tokens);
      const cacheCreation1hTokens = Math.min(
        cacheCreationTokens,
        asNonNegInt(
          (usage.cache_creation as Record<string, unknown> | undefined)
            ?.ephemeral_1h_input_tokens
        )
      );
      const cacheReadTokens = asNonNegInt(usage.cache_read_input_tokens);
      const outputTokens = asNonNegInt(usage.output_tokens);

      if (
        inputTokens === 0 &&
        cacheCreationTokens === 0 &&
        cacheReadTokens === 0 &&
        outputTokens === 0
      ) {
        return;
      }

      const sessionId =
        typeof row.sessionId === "string" && row.sessionId.length > 0
          ? row.sessionId
          : sessionFallback;

      const { family, costUSD } = computeTurnApiCostUSD(model, "claude", {
        inputTokens,
        cacheCreationTokens,
        cacheCreation1hTokens,
        cacheReadTokens,
        outputTokens,
      });

      const startsUserMessage = pendingUserMessage && !row.isSidechain;
      if (startsUserMessage) pendingUserMessage = false;

      const event: UsageEvent = {
        agent: "claude-code",
        sessionId,
        timestampMs,
        day: toUtcDay(timestampMs),
        model,
        modelFamily: family,
        inputTokens,
        cacheCreationTokens,
        cacheReadTokens,
        outputTokens,
        reasoningOutputTokens: 0,
        apiCostUSD: costUSD,
        startsUserMessage,
      };

      const msgId = typeof message?.id === "string" ? message.id : "";
      const reqId = typeof row.requestId === "string" ? row.requestId : "";
      const dedupeKey = msgId && reqId ? `${msgId}:${reqId}` : "";

      if (!dedupeKey) {
        unkeyedEvents.push(event);
      } else {
        const prev = deduped.get(dedupeKey);
        const eventTotal =
          event.inputTokens +
          event.cacheCreationTokens +
          event.cacheReadTokens +
          event.outputTokens;
        const prevTotal = prev
          ? prev.inputTokens +
            prev.cacheCreationTokens +
            prev.cacheReadTokens +
            prev.outputTokens
          : -1;
        // Streamed rows repeat a message: keep the flag from whichever had it.
        const starts = event.startsUserMessage || !!prev?.startsUserMessage;
        const kept = !prev || eventTotal >= prevTotal ? event : prev;
        kept.startsUserMessage = starts;
        deduped.set(dedupeKey, kept);
      }
    });
  }

  if (sawAssistantLine && !sawValidUsage) {
    throw new PlanfitLogFormatError(
      "claude-code",
      dirs[0] ?? "~/.claude/projects",
      "assistant messages found without recognizable message.usage token fields"
    );
  }

  return [...deduped.values(), ...unkeyedEvents].sort(
    (a, b) => a.timestampMs - b.timestampMs
  );
}
