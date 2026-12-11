import { z } from "zod";
import { getPageSpeed } from "@/server/features/web-vitals/webVitalsPageDetail";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  METRIC_INFO,
  PSI_CATEGORIES,
  PSI_CATEGORY_LABELS,
  formatMetricValue,
  type CruxMetric,
} from "@/shared/web-vitals";

const inputSchema = {
  projectId: projectIdSchema,
  url: z
    .string()
    .min(1)
    .max(2048)
    .describe(
      "The page to read, on the project's website, e.g. https://example.com/pricing or /pricing.",
    ),
  live: z
    .boolean()
    .optional()
    .describe(
      "Also check the page with Google right now (Chrome UX Report and PageSpeed Insights, mobile and desktop) and return those results next to the stored ones. Takes 20-60 seconds and is not saved. Default false.",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

const DEVICE: Record<string, string> = { PHONE: "mobile", DESKTOP: "desktop" };

function metricLine(metric: {
  metric: CruxMetric;
  p75: number;
  rating: string;
  goodShare?: number | null;
}) {
  const good =
    typeof metric.goodShare === "number"
      ? `, ${Math.round(metric.goodShare * 100)}% good`
      : "";
  return `- ${METRIC_INFO[metric.metric].label} ${formatMetricValue(metric.metric, metric.p75)} (${metric.rating}${good})`;
}

function scoreLine(scores: Record<string, number | null>) {
  return PSI_CATEGORIES.map(
    (c) => `${PSI_CATEGORY_LABELS[c]} ${scores[c] ?? "—"}`,
  ).join(", ");
}

export const getPageSpeedTool = {
  name: "get_page_speed",
  config: {
    title: "Get page speed",
    description:
      "Read the speed of one page of the project's website: its Chrome UX Report field data (real Chrome users, 28-day p75 of LCP, INP, CLS, FCP and TTFB with ratings and good shares, phone and desktop, with up to 26 weeks of trend) and its PageSpeed Insights lab scores (Performance, SEO, Accessibility, Best Practices) with the suggested fixes, as stored by the weekly speed check that covers every page in the sitemap. Pass live: true to also check the page with Google right now. Use get_web_vitals to find slow pages across the site first. Uses no credits. Pages with little traffic have no Chrome UX Report data.",
    inputSchema,
    outputSchema: z.looseObject({
      url: z.string(),
      tracked: z.string().nullable(),
      stored: z.looseObject({
        psi: z.array(z.looseObject({ strategy: z.string() })),
        crux: z.array(z.looseObject({ formFactor: z.string() })),
      }),
      live: z.looseObject({ checkedAt: z.string() }).nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: true,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const result = await getPageSpeed(
      {
        projectId: args.projectId,
        organizationId: context.auth.organizationId,
      },
      { url: args.url, live: args.live ?? false },
    );
    const lines: string[] = [
      `# ${result.url}`,
      result.tracked
        ? `Checked every week (${result.tracked === "manual" ? "added by hand" : `from the ${result.tracked === "home" ? "home page" : "sitemap"}`}).`
        : "Not in the weekly check: the sitemap does not list it. Pass live: true to check it now.",
      "",
      "## Chrome UX Report (field data, p75, stored)",
    ];
    if (result.stored.crux.length === 0) {
      lines.push("No field data: too little Chrome traffic on this page.");
    }
    for (const target of result.stored.crux) {
      lines.push(
        `${DEVICE[target.formFactor]} (period ending ${target.periodEnd}):`,
      );
      for (const m of target.metrics) {
        const change =
          m.change === null
            ? ""
            : ` (${m.change > 0 ? "+" : ""}${m.metric === "cls" ? m.change.toFixed(2) : Math.round(m.change)}${METRIC_INFO[m.metric].unit} vs last week)`;
        lines.push(`${metricLine(m)}${change}`);
      }
    }
    lines.push("", "## PageSpeed Insights (lab, stored)");
    if (result.stored.psi.length === 0) lines.push("Not checked yet.");
    for (const r of result.stored.psi) {
      if (r.errorMessage) {
        lines.push(`${r.strategy}: failed (${r.errorMessage})`);
        continue;
      }
      lines.push(`${r.strategy}, ${r.checkedAt}: ${scoreLine(r.scores)}`);
      for (const o of r.opportunities) {
        lines.push(
          `  - Fix: ${o.title}${o.displayValue ? ` (${o.displayValue})` : ""}`,
        );
      }
    }
    if (result.live) {
      lines.push("", `## Live check (${result.live.checkedAt}, not saved)`);
      for (const c of result.live.crux) {
        if (c.errorMessage) {
          lines.push(
            `CrUX ${DEVICE[c.formFactor]}: failed (${c.errorMessage})`,
          );
        } else if (c.metrics.length === 0) {
          lines.push(`CrUX ${DEVICE[c.formFactor]}: no field data.`);
        } else {
          lines.push(
            `CrUX ${DEVICE[c.formFactor]} (period ending ${c.periodEnd}):`,
          );
          lines.push(...c.metrics.map(metricLine));
        }
      }
      for (const p of result.live.psi) {
        if (!p.scores) {
          lines.push(`PageSpeed ${p.strategy}: failed (${p.errorMessage})`);
          continue;
        }
        lines.push(`PageSpeed ${p.strategy}: ${scoreLine(p.scores)}`);
        for (const o of p.opportunities) {
          lines.push(
            `  - Fix: ${o.title}${o.displayValue ? ` (${o.displayValue})` : ""}`,
          );
        }
      }
    }
    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/web-vitals`,
      ),
      structuredContent: result,
    });
  }),
};
