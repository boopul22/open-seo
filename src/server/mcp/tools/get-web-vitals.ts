import { z } from "zod";
import { WebVitalsService } from "@/server/features/web-vitals/WebVitalsService";
import { GOOGLE_KEY_MISSING_MESSAGE } from "@/server/features/web-vitals/webVitalsRun";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  METRIC_INFO,
  PSI_CATEGORY_LABELS,
  formatMetricValue,
} from "@/shared/web-vitals";

const inputSchema = {
  projectId: projectIdSchema,
  weeks: z
    .number()
    .int()
    .min(1)
    .max(26)
    .optional()
    .describe(
      "Weeks of Chrome UX Report trend to include per metric. Defaults to 4.",
    ),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

const DEVICE: Record<string, string> = { PHONE: "mobile", DESKTOP: "desktop" };

function signed(value: number, digits = 0): string {
  const rounded = Number(value.toFixed(digits));
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

export const getWebVitalsTool = {
  name: "get_web_vitals",
  config: {
    title: "Get Web Vitals",
    description:
      "Read the project's weekly Google speed check: Chrome UX Report field data (real Chrome users, 28-day p75 of LCP, INP, CLS, FCP and TTFB with good/needs-improvement/poor shares, for phone and desktop, for the origin and each checked page) and PageSpeed Insights lab scores (Performance, SEO, Accessibility, Best Practices, plus the top 5 fixes) for the home page and up to 5 chosen pages. Each value comes with its change since the previous week, and `regressions` lists metrics whose rating got worse (e.g. good → needs improvement) and scores that dropped 10 or more points. Runs every Monday; uses no credits. Sites with little traffic have no Chrome UX Report data.",
    inputSchema,
    outputSchema: z.looseObject({
      keyConfigured: z.boolean(),
      domain: z.string().nullable(),
      lastRun: z
        .looseObject({ status: z.string(), startedAt: z.string() })
        .nullable(),
      crux: z.array(z.looseObject({ url: z.string(), formFactor: z.string() })),
      psi: z.array(z.looseObject({ url: z.string(), strategy: z.string() })),
      regressions: z.array(z.looseObject({ message: z.string() })),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const overview = await WebVitalsService.getOverview(
      {
        projectId: args.projectId,
        organizationId: context.auth.organizationId,
      },
      args.weeks ?? 4,
    );
    const lines: string[] = [];
    if (!overview.keyConfigured) lines.push(`${GOOGLE_KEY_MISSING_MESSAGE}.`);
    if (!overview.domain) lines.push("The project has no website.");
    lines.push(
      overview.lastRun
        ? `Last check: ${overview.lastRun.startedAt} (${overview.lastRun.status}).`
        : "No check has run yet.",
    );

    lines.push("", "## Regressions since last week");
    lines.push(
      ...(overview.regressions.length > 0
        ? overview.regressions.map((r) => `- ${r.message}`)
        : ["None."]),
    );

    lines.push("", "## Chrome UX Report (field data, p75)");
    if (overview.crux.length === 0) {
      lines.push(
        "No field data: Chrome UX Report has too little traffic data for this site.",
      );
    }
    for (const target of overview.crux) {
      lines.push(
        `${target.scope === "origin" ? "Origin" : "Page"} ${target.url}, ${DEVICE[target.formFactor]} (period ending ${target.periodEnd}):`,
      );
      for (const m of target.metrics) {
        const change =
          m.change === null
            ? ""
            : `, ${signed(m.change, m.metric === "cls" ? 2 : 0)}${METRIC_INFO[m.metric].unit} vs last week`;
        lines.push(
          `- ${METRIC_INFO[m.metric].label} ${formatMetricValue(m.metric, m.p75)} (${m.rating}${change}${m.regression ? ", REGRESSION" : ""})`,
        );
      }
    }

    lines.push("", "## PageSpeed Insights (lab)");
    if (overview.psi.length === 0) lines.push("No PageSpeed results yet.");
    for (const result of overview.psi) {
      if (result.errorMessage) {
        lines.push(
          `${result.url}, ${result.strategy}: failed (${result.errorMessage})`,
        );
        continue;
      }
      const scores = result.categories
        .map(
          (c) =>
            `${PSI_CATEGORY_LABELS[c.category]} ${c.score ?? "—"}${c.change ? ` (${signed(c.change)})` : ""}`,
        )
        .join(", ");
      lines.push(`${result.url}, ${result.strategy}: ${scores}`);
      for (const o of result.opportunities) {
        lines.push(
          `  - Fix: ${o.title}${o.displayValue ? ` (${o.displayValue})` : ""}`,
        );
      }
    }

    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/web-vitals`,
      ),
      structuredContent: overview,
    });
  }),
};
