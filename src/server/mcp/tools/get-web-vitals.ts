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
  device: z
    .enum(["mobile", "desktop"])
    .optional()
    .describe("Device for the page list and fixes. Defaults to mobile."),
  filter: z
    .enum(["all", "slow", "poor-field", "failed", "no-field-data"])
    .optional()
    .describe(
      "Which pages to list: all (default), slow (Performance under 50), poor-field (real-user Core Web Vitals rated poor), failed (PageSpeed could not check the page), or no-field-data.",
    ),
  search: z
    .string()
    .max(200)
    .optional()
    .describe("Only list pages whose URL contains this text, e.g. /blog/."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("Pages to list, slowest first. Defaults to 25."),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Pages to skip, to page through the list. Defaults to 0."),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

const DEVICE: Record<string, string> = { PHONE: "mobile", DESKTOP: "desktop" };

// Regressions listed; the rest are counted.
const MAX_LISTED = 25;

type Page = Awaited<
  ReturnType<typeof WebVitalsService.getOverview>
>["pages"][number];
type Filter = NonNullable<Args["filter"]>;

function pageMatches(page: Page, device: Args["device"], filter: Filter) {
  const scores = device === "desktop" ? page.desktop : page.mobile;
  const field = device === "desktop" ? page.cruxDesktop : page.cruxPhone;
  if (filter === "failed") return Boolean(scores?.errorMessage);
  if (filter === "slow") {
    return typeof scores?.performance === "number" && scores.performance < 50;
  }
  if (filter === "poor-field") return field?.rating === "poor";
  if (filter === "no-field-data") return !field;
  return true;
}

function pageLine(page: Page, device: Args["device"]) {
  const scores = device === "desktop" ? page.desktop : page.mobile;
  const field = device === "desktop" ? page.cruxDesktop : page.cruxPhone;
  const lab = !scores
    ? "not checked yet"
    : scores.errorMessage
      ? `failed (${scores.errorMessage.slice(0, 120)})`
      : `Perf ${scores.performance ?? "—"}${scores.performanceChange ? ` (${signed(scores.performanceChange)})` : ""}, SEO ${scores.seo ?? "—"}, A11y ${scores.accessibility ?? "—"}, BP ${scores.bestPractices ?? "—"}`;
  const fieldText = field
    ? `field ${field.rating}${field.lcp !== null ? ` LCP ${formatMetricValue("lcp", field.lcp)}` : ""}${field.inp !== null ? ` INP ${formatMetricValue("inp", field.inp)}` : ""}${field.cls !== null ? ` CLS ${formatMetricValue("cls", field.cls)}` : ""}`
    : "no field data";
  return `- ${page.url} | ${lab} | ${fieldText}`;
}

function signed(value: number, digits = 0): string {
  const rounded = Number(value.toFixed(digits));
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

export const getWebVitalsTool = {
  name: "get_web_vitals",
  config: {
    title: "Get Web Vitals",
    description:
      "Read the project's weekly Google speed check, which covers every live page of the website (found in its sitemaps each run). Returns Chrome UX Report field data for the whole site (real Chrome users, 28-day p75 of LCP, INP, CLS, FCP and TTFB with good/needs-improvement/poor shares, phone and desktop), the home page's PageSpeed Insights scores (Performance, SEO, Accessibility, Best Practices), a summary of all pages (how many were checked, failed, and rated poor), a page list with every page's lab scores and field-data rating (filter by slow, poor field data, failed or URL; sorted slowest first; page through it with limit and offset), the most common fixes across pages, and `regressions`: metrics whose rating got worse since last week and scores that dropped 10 or more points. Runs every Monday; uses no credits. Pages with little traffic have no Chrome UX Report data.",
    inputSchema,
    outputSchema: z.looseObject({
      keyConfigured: z.boolean(),
      domain: z.string().nullable(),
      lastRun: z
        .looseObject({ status: z.string(), startedAt: z.string() })
        .nullable(),
      crux: z.array(z.looseObject({ url: z.string(), formFactor: z.string() })),
      psi: z.array(z.looseObject({ url: z.string(), strategy: z.string() })),
      pagesTotal: z.number(),
      pagesMatched: z.number(),
      pages: z.array(z.looseObject({ url: z.string() })),
      nextOffset: z.number().nullable(),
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
    const device = args.device ?? "mobile";
    const filter = args.filter ?? "all";
    const search = args.search?.trim().toLowerCase();
    const perf = (p: Page) =>
      (device === "desktop" ? p.desktop : p.mobile)?.performance ?? null;
    const matched = sort(
      pages.filter(
        (p) =>
          pageMatches(p, device, filter) &&
          (!search || p.url.toLowerCase().includes(search)),
      ),
      (a, b) => {
        const pa = perf(a);
        const pb = perf(b);
        if (pa === null || pb === null)
          return pa === pb ? 0 : pa === null ? 1 : -1;
        return pa - pb;
      },
    );
    const offset = args.offset ?? 0;
    const listed = matched.slice(offset, offset + (args.limit ?? 25));
    const nextOffset =
      offset + listed.length < matched.length ? offset + listed.length : null;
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

    lines.push(
      "",
      `## Pages (${device}, ${filter}${search ? `, URL contains "${search}"` : ""}), slowest first: ${listed.length === 0 ? "none" : `${offset + 1}-${offset + listed.length} of ${matched.length}`}`,
    );
    lines.push(...listed.map((page) => pageLine(page, device)));
    if (nextOffset !== null) {
      lines.push(`More: call again with offset ${nextOffset}.`);
    }
    lines.push(
      "Use get_page_speed with a page's URL for its full metrics, trend and fixes.",
    );

    lines.push("", `## Most common fixes (${device})`);
    if (overview.fixes[device].length === 0) lines.push("None.");
    for (const fix of overview.fixes[device]) {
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
      pagesTotal: pages.length,
      pagesChecked: checked.length,
      pagesFailed: failed.length,
      pagesMatched: matched.length,
      pages: listed,
      nextOffset,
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
