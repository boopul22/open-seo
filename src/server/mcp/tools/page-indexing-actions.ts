import { z } from "zod";
import { IndexingService } from "@/server/features/gsc/indexing/IndexingService";
import { ProjectService } from "@/server/features/projects/services/ProjectService";
import { buildProjectMeta, type ToolContext } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable } from "@/server/mcp/table";
import { buildDashboardUrl } from "@/server/mcp/urls";
import { gscLabel, sitemapStatus } from "@/shared/gsc-indexing";

const inputSchema = { projectId: projectIdSchema } as const;
type Args = z.infer<z.ZodObject<typeof inputSchema>>;

const outputSchema = z.looseObject({
  ok: z.boolean(),
  ...optionalMetaOutputSchema,
});

export const getSearchConsoleSitemapsTool = {
  name: "get_search_console_sitemaps",
  config: {
    title: "Get sitemaps (Search Console)",
    description:
      "Search Console's Sitemaps report for the project's connected property, read live from Google: each submitted sitemap with its Type, Submitted and Last read dates, Status (Success, Has errors, Couldn't fetch, Pending), errors, warnings, Discovered pages and Discovered videos. Google no longer reports indexed pages per sitemap; use get_page_indexing with submitted: true for that. Uses no credits.",
    inputSchema,
    outputSchema,
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/indexing`,
    );
    const result = await IndexingService.listSitemaps({
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
    });
    if (!result.ok) {
      return mcpResponse({
        text: result.message,
        meta,
        structuredContent: { ok: false, message: result.message },
      });
    }
    const text =
      result.sitemaps.length === 0
        ? "No sitemaps are submitted in Search Console for this property."
        : [
            `# Sitemaps (${result.sitemaps.length})`,
            formatMcpTable(result.sitemaps, [
              { header: "sitemap", value: (r) => r.path },
              {
                header: "type",
                value: (r) =>
                  r.isIndex ? "Sitemap index" : gscLabel("sitemapType", r.type),
              },
              {
                header: "submitted",
                value: (r) => r.lastSubmitted?.slice(0, 10),
              },
              {
                header: "last read",
                value: (r) => r.lastDownloaded?.slice(0, 10),
              },
              { header: "status", value: (r) => sitemapStatus(r) },
              { header: "errors", value: (r) => r.errors },
              { header: "warnings", value: (r) => r.warnings },
              { header: "discovered pages", value: (r) => r.discoveredPages },
              { header: "discovered videos", value: (r) => r.discoveredVideos },
            ]),
          ].join("\n");
    return mcpResponse({
      text,
      meta,
      structuredContent: { ok: true, sitemaps: result.sitemaps },
    });
  }),
};

const RUN_MESSAGES = {
  started:
    "Started a Page indexing check. It reads the sitemaps and Search Analytics pages, then inspects the pages due (never inspected first, then the oldest) within today's URL Inspection quota. Read the result with get_page_indexing in a few minutes.",
  not_connected:
    "Search Console is not connected for this project. Connect it in the project's Integrations first.",
  already_running:
    "A Page indexing check is already running for this project. Read its progress with get_page_indexing.",
  busy: "Many Page indexing checks are running right now. Try again in a few minutes.",
} as const;

const runInputSchema = {
  projectId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The project to check. Omit to start a check for every project connected to Search Console.",
    ),
} as const;
type RunArgs = z.infer<z.ZodObject<typeof runInputSchema>>;

const runOne = withMcpProjectAuth(
  async (args: { projectId: string }, context) => {
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/indexing`,
    );
    const outcome = await IndexingService.runNow({
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
    });
    return mcpResponse({
      text: RUN_MESSAGES[outcome.status],
      meta,
      structuredContent: {
        ok: outcome.status === "started",
        status: outcome.status,
      },
    });
  },
);

/** Every project the caller can see, one check each. */
async function runAll(context: ToolContext) {
  const projects = await ProjectService.listProjects(context.auth);
  const outcomes = [];
  for (const project of projects) {
    const outcome = await IndexingService.runNow({
      projectId: project.id,
      organizationId: context.auth.organizationId,
    });
    outcomes.push({
      projectId: project.id,
      site: project.domain ?? project.name,
      status: outcome.status,
    });
  }
  const started = outcomes.filter((row) => row.status === "started").length;
  return mcpResponse({
    text: [
      `Started ${started} Page indexing check${started === 1 ? "" : "s"}. Each reads its sitemaps and Search Analytics pages, then inspects the pages due within the property's daily quota. Read the results with get_page_indexing_overview in a few minutes.`,
      formatMcpTable(outcomes, [
        { header: "site", value: (r) => r.site },
        {
          header: "result",
          value: (r) =>
            r.status === "started"
              ? "started"
              : r.status === "already_running"
                ? "already running"
                : r.status === "not_connected"
                  ? "Search Console not connected"
                  : "busy, try again in a few minutes",
        },
      ]),
    ].join("\n"),
    meta: { url: buildDashboardUrl(context.auth.baseUrl, "/") },
    structuredContent: { ok: started > 0, outcomes },
  });
}

export const runPageIndexingCheckTool = {
  name: "run_page_indexing_check",
  config: {
    title: "Run page indexing check (Search Console)",
    description:
      "Starts a Page indexing check now instead of waiting for the daily one, for one project or, with projectId omitted, every project connected to Search Console: rereads each site's sitemaps and Search Analytics pages and inspects the pages due with the URL Inspection API, within the property's daily quota (Google allows 2,000 inspections a day; the daily check uses up to 1,800). Returns at once; read the results with get_page_indexing_overview or get_page_indexing. Uses no credits.",
    inputSchema: runInputSchema,
    outputSchema,
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: (args: RunArgs, context: ToolContext) =>
    args.projectId
      ? runOne({ projectId: args.projectId }, context)
      : runAll(context),
};
