import { sort } from "remeda";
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

// Lines kept for lists that grow with the site.
const MAX_LISTED = 25;

function signed(value: number, digits = 0): string {
  const rounded = Number(value.toFixed(digits));
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

export const getWebVitalsTool = {
  name: "get_web_vitals",
  config: {
    title: "Get Web Vitals",
    description:
      "Read the project's weekly Google speed check, which covers every live page of the website (found in its sitemaps each run). Returns Chrome UX Report field data for the whole site (real Chrome users, 28-day p75 of LCP, INP, CLS, FCP and TTFB with good/needs-improvement/poor shares, phone and desktop), the home page's PageSpeed Insights scores (Performance, SEO, Accessibility, Best Practices), a summary of all pages (how many were checked, failed, and rated poor), the 25 slowest pages on mobile, the most common fixes across pages, and `regressions`: metrics whose rating got worse since last week and scores that dropped 10 or more points. Runs every Monday; uses no credits. Pages with little traffic have no Chrome UX Report data.",
    inputSchema,
    outputSchema: z.looseObject({
      keyConfigured: z.boolean(),
      domain: z.string().nullable(),
      lastRun: z
        .looseObject({ status: z.string(), startedAt: z.string() })
        .nullable(),
      crux: z.array(z.looseObject({ url: z.string(), formFactor: z.string() })),
      psi: z.array(z.looseObject({ url: z.string(), strategy: z.string() })),
      pagesChecked: z.number(),
      slowestPages: z.array(z.looseObject({ url: z.string() })),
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

    const { pages } = overview;
    const checked = pages.filter((p) => p.mobile && !p.mobile.errorMessage);
    const failed = pages.filter((p) => p.mobile?.errorMessage);
    const slowest = sort(
      checked.filter((p) => p.mobile?.performance !== null),
      (a, b) => (a.mobile?.performance ?? 0) - (b.mobile?.performance ?? 0),
    ).slice(0, MAX_LISTED);
    lines.push(
      "",
      `## Pages: ${pages.length} live pages, ${checked.length} checked on mobile, ${failed.length} failed`,
      `Poor field data (phone): ${pages.filter((p) => p.cruxPhone?.rating === "poor").length} pages. No field data: ${pages.filter((p) => !p.cruxPhone).length} pages (too little traffic).`,
    );

    lines.push(
      "",
      `## Regressions since last week (${overview.regressions.length})`,
    );
    lines.push(
      ...(overview.regressions.length > 0
        ? overview.regressions.slice(0, MAX_LISTED).map((r) => `- ${r.message}`)
        : ["None."]),
    );

    lines.push("", "## Chrome UX Report for the whole site (field data, p75)");
    if (overview.crux.length === 0) {
      lines.push(
        "No field data: Chrome UX Report has too little traffic data for this site.",
      );
    }
    for (const target of overview.crux) {
      lines.push(
        `${target.url}, ${DEVICE[target.formFactor]} (period ending ${target.periodEnd}):`,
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

    lines.push("", "## Home page, PageSpeed Insights (lab)");
    if (overview.psi.length === 0) lines.push("No PageSpeed results yet.");
    for (const result of overview.psi) {
      if (result.errorMessage) {
        lines.push(`${result.strategy}: failed (${result.errorMessage})`);
        continue;
      }
      const scores = result.categories
        .map(
          (c) =>
            `${PSI_CATEGORY_LABELS[c.category]} ${c.score ?? "—"}${c.change ? ` (${signed(c.change)})` : ""}`,
        )
        .join(", ");
      lines.push(`${result.strategy}: ${scores}`);
    }

    lines.push("", "## Slowest pages (mobile Performance)");
    if (slowest.length === 0) lines.push("No PageSpeed results yet.");
    for (const page of slowest) {
      const field = page.cruxPhone
        ? `, field data ${page.cruxPhone.rating}`
        : "";
      lines.push(`- ${page.mobile?.performance} ${page.url}${field}`);
    }

    lines.push("", "## Most common fixes (mobile)");
    if (overview.fixes.mobile.length === 0) lines.push("None.");
    for (const fix of overview.fixes.mobile) {
      lines.push(
        `- ${fix.title}: ${fix.pages} pages${fix.savingsMs > 0 ? `, up to ${formatMetricValue("lcp", fix.savingsMs)} saved` : ""}`,
      );
    }

    const structured = {
      keyConfigured: overview.keyConfigured,
      domain: overview.domain,
      lastRun: overview.lastRun,
      crux: overview.crux,
      psi: overview.psi,
      pagesChecked: checked.length,
      pagesFailed: failed.length,
      slowestPages: slowest,
      fixes: overview.fixes,
      regressions: overview.regressions.slice(0, MAX_LISTED),
    };

    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/web-vitals`,
      ),
      structuredContent: structured,
    });
  }),
};
