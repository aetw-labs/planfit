#!/usr/bin/env node
import { resolve } from "node:path";
import { dataset as bundledDataset, type CodingPlansDataset } from "coding-plans";
import { readClaudeCodeUsage } from "./readers/claude-code.js";
import { readCodexUsage } from "./readers/codex.js";
import { buildUsageProfile } from "./usage/windows.js";
import { simulatePlans } from "./simulate.js";
import { renderTerminalTable } from "./render/table.js";
import { renderUsageCardPng } from "./render/card.js";
import { PlanfitLogFormatError } from "./types.js";

const REMOTE_PLANS_URL =
  "https://raw.githubusercontent.com/aetw-labs/coding-plans/main/dist/plans.json";

export interface CliOptions {
  days: number;
  json: boolean;
  cardPath: string | null;
  refresh: boolean;
  showAll: boolean;
  annual: boolean;
  help: boolean;
  version: boolean;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    days: 30,
    json: false,
    cardPath: null,
    refresh: false,
    showAll: false,
    annual: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--version" || arg === "-v") {
      opts.version = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--refresh") {
      opts.refresh = true;
    } else if (arg === "--all") {
      opts.showAll = true;
    } else if (arg === "--annual") {
      opts.annual = true;
    } else if (arg === "--days" || arg === "-d") {
      const val = Number(argv[i + 1]);
      if (!Number.isFinite(val) || val <= 0 || val > 365) {
        throw new Error("--days must be a number between 1 and 365 (e.g. --days 30)");
      }
      opts.days = Math.round(val);
      i += 1;
    } else if (arg.startsWith("--days=")) {
      const val = Number(arg.slice("--days=".length));
      if (!Number.isFinite(val) || val <= 0 || val > 365) {
        throw new Error("--days must be a number between 1 and 365");
      }
      opts.days = Math.round(val);
    } else if (arg === "--card") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        opts.cardPath = next;
        i += 1;
      } else {
        opts.cardPath = "planfit-card.png";
      }
    } else if (arg.startsWith("--card=")) {
      opts.cardPath = arg.slice("--card=".length) || "planfit-card.png";
    } else {
      throw new Error(`Unknown flag "${arg}". Run planfit --help for usage.`);
    }
  }

  return opts;
}

function printHelp(): void {
  console.log(`planfit — replay your Claude Code & Codex usage against every AI coding plan

Usage:
  npx planfit [options]

Options:
  --days <n>       Lookback window in days (default: 30; common: 7, 30, 90)
  --json           Output full machine-readable JSON report
  --card [path]    Write a 1200x630 PNG usage card (default: ./planfit-card.png)
  --all            Show every vendor tier in the terminal table
  --annual         Use effective monthly prices for annual billing where available
  --refresh        Fetch latest plans.json from github.com/aetw-labs/coding-plans
  -h, --help       Show this help text
  -v, --version    Show planfit and coding-plans versions

Privacy:
  Reads ~/.claude/projects and ~/.codex/sessions locally (read-only, offline by default).
  Never uploads logs, prompts, or file names.`);
}

async function loadDataset(refresh: boolean): Promise<CodingPlansDataset> {
  if (!refresh) {
    return bundledDataset;
  }
  const res = await fetch(REMOTE_PLANS_URL);
  if (!res.ok) {
    throw new Error(
      `--refresh failed with HTTP ${res.status} from ${REMOTE_PLANS_URL}`
    );
  }
  return (await res.json()) as CodingPlansDataset;
}

async function run(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.version) {
    console.log(
      `planfit v0.1.2 (coding-plans v${bundledDataset.version}, verified ${bundledDataset.verifiedOn})`
    );
    return;
  }

  const dataset = await loadDataset(opts.refresh);
  const untilMs = Date.now();
  const sinceMs = untilMs - opts.days * 24 * 3600 * 1000;

  const claudeEvents = readClaudeCodeUsage({ sinceMs, untilMs });
  const codexEvents = readCodexUsage({ sinceMs, untilMs });
  const profile = buildUsageProfile([...claudeEvents, ...codexEvents], {
    days: opts.days,
    sinceMs,
    untilMs,
  });
  const report = simulatePlans(dataset, profile, sinceMs, { annual: opts.annual });

  if (opts.cardPath) {
    const target = resolve(process.cwd(), opts.cardPath);
    await renderUsageCardPng(report, target);
    if (!opts.json) {
      console.error(`Wrote 1200x630 usage card to ${target}`);
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(renderTerminalTable(report, { showAll: opts.showAll }));
  }
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith("/cli.js") ||
    process.argv[1].endsWith("\\cli.js") ||
    process.argv[1].endsWith("/cli.ts") ||
    process.argv[1].endsWith("\\cli.ts") ||
    process.argv[1].endsWith("/planfit"));

if (isDirectRun) {
  run().catch((err: unknown) => {
    if (err instanceof PlanfitLogFormatError) {
      console.error(err.message);
      process.exit(2);
    }
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
