import type { ModelFamily } from "coding-plans";

export type AgentKind = "claude-code" | "codex";

export interface UsageEvent {
  agent: AgentKind;
  sessionId: string;
  timestampMs: number;
  /** UTC YYYY-MM-DD */
  day: string;
  model: string;
  modelFamily: ModelFamily;
  /** Uncached fresh input tokens */
  inputTokens: number;
  /** Prompt cache write tokens (Claude Code) */
  cacheCreationTokens: number;
  /** Prompt cache read / cached input tokens */
  cacheReadTokens: number;
  /** Standard + reasoning output tokens */
  outputTokens: number;
  /** Subset of outputTokens attributed to reasoning (Codex) */
  reasoningOutputTokens: number;
  /** Estimated pay-as-you-go API cost for this event in USD */
  apiCostUSD: number;
  /** True on the first model call after a message the user sent */
  startsUserMessage: boolean;
}

export interface AgentSummary {
  agent: AgentKind;
  sessions: number;
  /** Messages the user sent (what vendors count) */
  userMessages: number;
  /** Model calls (one message can trigger dozens) */
  turns: number;
  /** Total input tokens including cached + cache creation (matches ccusage input view + breakdown) */
  totalInputTokens: number;
  uncachedInputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  apiCostUSD: number;
}

export class PlanfitLogFormatError extends Error {
  public readonly agent: AgentKind;
  public readonly logDir: string;

  constructor(agent: AgentKind, logDir: string, detail: string) {
    super(
      `planfit can't read ${agent === "claude-code" ? "Claude Code" : "Codex"} logs in ${logDir} (${detail}). Please open an issue at https://github.com/aetw-labs/planfit/issues`
    );
    this.name = "PlanfitLogFormatError";
    this.agent = agent;
    this.logDir = logDir;
  }
}
