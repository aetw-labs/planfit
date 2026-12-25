import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import type { SimulationReport } from "../simulate.js";
import { formatTokensCompact } from "./table.js";

type VNodeChild = VNode | string | number | boolean | null | undefined;
interface VNode {
  type: string;
  props: Record<string, unknown> & { children?: VNodeChild | VNodeChild[] };
}

// Minimal JSX factory for Satori (zero React runtime needed)
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      [elemName: string]: Record<string, unknown>;
    }
  }
}

function h(
  type: string,
  props: Record<string, unknown> | null,
  ...children: VNodeChild[]
): VNode {
  const flat: VNodeChild[] = [];
  for (const child of children) {
    if (Array.isArray(child)) {
      flat.push(...child);
    } else if (child !== false && child !== null && child !== undefined) {
      flat.push(typeof child === "number" ? String(child) : child);
    }
  }
  return {
    type,
    props: {
      ...(props ?? {}),
      children: flat.length === 0 ? undefined : flat.length === 1 ? flat[0] : flat,
    },
  };
}

function resolveFontsDir(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  // Works from both src/render/ (vitest) and dist/render/ (compiled CLI)
  return join(here, "..", "..", "assets", "fonts");
}

function cleanVerdictBadge(verdict: SimulationReport["evaluations"][number]["verdict"]): {
  text: string;
  bg: string;
  fg: string;
} {
  switch (verdict) {
    case "cheapest_fit":
      return { text: "CHEAPEST FIT", bg: "#064e3b", fg: "#6ee7b7" };
    case "fits":
      return { text: "FITS", bg: "#14532d", fg: "#86efac" };
    case "likely_fits":
      return { text: "LIKELY FITS", bg: "#14532d", fg: "#86efac" };
    case "borderline":
      return { text: "BORDERLINE", bg: "#78350f", fg: "#fcd34d" };
    case "too_small":
      return { text: "HITS LIMIT", bg: "#7f1d1d", fg: "#fca5a5" };
    case "limit_not_published":
      return { text: "UNPUBLISHED CAP", bg: "#27272a", fg: "#a1a1aa" };
    case "reference":
      return { text: "API PAYG", bg: "#1e293b", fg: "#93c5fd" };
  }
}

export async function renderUsageCardPng(
  report: SimulationReport,
  outputPath?: string
): Promise<Buffer> {
  const fontsDir = resolveFontsDir();
  const regularFont = readFileSync(join(fontsDir, "JetBrainsMono-Regular.ttf"));
  const boldFont = readFileSync(join(fontsDir, "JetBrainsMono-Bold.ttf"));

  const { profile, cheapestPublishedFit, apiPayAsYouGoMonthlyUSD } = report;
  const publishedOrVerdict = report.evaluations.filter(
    (e) => e.verdict !== "limit_not_published" && e.verdict !== "reference"
  );
  const apiRef = report.evaluations.find((e) => e.planId === "api-pay-as-you-go");
  const flagshipFallbacks = report.evaluations.filter((e) =>
    ["claude-code-pro", "claude-code-max", "claude-code-ultra", "codex-pro-100"].includes(
      e.planId
    )
  );
  const topRows = [
    ...publishedOrVerdict.slice(0, 4),
    ...flagshipFallbacks,
    ...(apiRef ? [apiRef] : []),
  ]
    .filter((row, idx, arr) => arr.findIndex((r) => r.planId === row.planId) === idx)
    .slice(0, 5);
  const cachedTotal =
    profile.totals.cacheReadTokens + profile.totals.cacheCreationTokens;

  const verdictHeadline = cheapestPublishedFit
    ? `${cheapestPublishedFit.displayName} (${cheapestPublishedFit.priceLabel}/mo)`
    : `API PAYG ≈ $${apiPayAsYouGoMonthlyUSD.toFixed(0)}/mo`;

  const element = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "1200px",
        height: "630px",
        backgroundColor: "#09090b",
        color: "#fafafa",
        padding: "48px 56px",
        fontFamily: "JetBrains Mono",
        border: "2px solid #27272a",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              fontSize: "18px",
              color: "#a1a1aa",
              letterSpacing: "0.06em",
            }}
          >
            {`NPX PLANFIT${report.annualPricing ? " · ANNUAL RATES" : ""} · LAST ${profile.days} DAYS (${profile.sinceIso} -> ${profile.untilIso})`}
          </div>
          <div
            style={{
              display: "flex",
              fontSize: "26px",
              fontWeight: 700,
              color: "#fafafa",
              marginTop: "6px",
            }}
          >
            {`Best verified fit: ${verdictHeadline}`}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            flexShrink: 0,
            padding: "10px 18px",
            backgroundColor: "#18181b",
            border: "1px solid #3f3f46",
            borderRadius: "8px",
            fontSize: "16px",
            color: "#d4d4d8",
          }}
        >
          {`API equiv ≈ $${apiPayAsYouGoMonthlyUSD.toFixed(2)}/mo`}
        </div>
      </div>

      {/* Stat boxes */}
      <div
        style={{
          display: "flex",
          gap: "20px",
          marginTop: "8px",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            backgroundColor: "#18181b",
            border: "1px solid #27272a",
            borderRadius: "10px",
            padding: "18px 22px",
          }}
        >
          <div style={{ display: "flex", fontSize: "14px", color: "#a1a1aa" }}>
            SESSIONS (CLAUDE / CODEX)
          </div>
          <div
            style={{
              display: "flex",
              fontSize: "28px",
              fontWeight: 700,
              marginTop: "6px",
            }}
          >
            {`${profile.byAgent["claude-code"].sessions} / ${profile.byAgent.codex.sessions}`}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            backgroundColor: "#18181b",
            border: "1px solid #27272a",
            borderRadius: "10px",
            padding: "18px 22px",
          }}
        >
          <div style={{ display: "flex", fontSize: "14px", color: "#a1a1aa" }}>
            INPUT TOKENS (CACHED)
          </div>
          <div
            style={{
              display: "flex",
              fontSize: "28px",
              fontWeight: 700,
              marginTop: "6px",
            }}
          >
            {`${formatTokensCompact(profile.totals.totalInputTokens)} (${formatTokensCompact(cachedTotal)})`}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            backgroundColor: "#18181b",
            border: "1px solid #27272a",
            borderRadius: "10px",
            padding: "18px 22px",
          }}
        >
          <div style={{ display: "flex", fontSize: "14px", color: "#a1a1aa" }}>
            OUTPUT TOKENS
          </div>
          <div
            style={{
              display: "flex",
              fontSize: "28px",
              fontWeight: 700,
              marginTop: "6px",
            }}
          >
            {formatTokensCompact(profile.totals.outputTokens)}
          </div>
        </div>
      </div>

      {/* Top plan rows */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#121215",
          border: "1px solid #27272a",
          borderRadius: "10px",
          padding: "18px 24px",
          gap: "10px",
        }}
      >
        {topRows.map((row) => {
          const badge = cleanVerdictBadge(row.verdict);
          return (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "17px",
                padding: "6px 0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  width: "340px",
                  fontWeight: 700,
                  color: "#f4f4f5",
                }}
              >
                {row.displayName.slice(0, 28)}
              </div>
              <div style={{ display: "flex", width: "120px", color: "#d4d4d8" }}>
                {`${row.priceLabel}/mo`}
              </div>
              <div
                style={{
                  display: "flex",
                  flex: 1,
                  color: "#a1a1aa",
                  fontSize: "15px",
                }}
              >
                {row.limitStatus.slice(0, 42)}
              </div>
              <div
                style={{
                  display: "flex",
                  padding: "4px 12px",
                  borderRadius: "6px",
                  backgroundColor: badge.bg,
                  color: badge.fg,
                  fontSize: "13px",
                  fontWeight: 700,
                }}
              >
                {badge.text}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: "14px",
          color: "#71717a",
        }}
      >
        <div style={{ display: "flex" }}>
          {`Data: coding-plans v${report.dataVersion} (verified ${report.dataVerifiedOn}) · 100% local & offline`}
        </div>
        <div style={{ display: "flex" }}>github.com/aetw-labs/planfit</div>
      </div>
    </div>
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const svg = await satori(element as any, {
    width: 1200,
    height: 630,
    fonts: [
      {
        name: "JetBrains Mono",
        data: regularFont,
        weight: 400,
        style: "normal",
      },
      {
        name: "JetBrains Mono",
        data: boldFont,
        weight: 700,
        style: "normal",
      },
    ],
  });

  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1200 },
  });
  const pngBuffer = resvg.render().asPng();

  if (outputPath) {
    writeFileSync(outputPath, pngBuffer);
  }
  return pngBuffer;
}
