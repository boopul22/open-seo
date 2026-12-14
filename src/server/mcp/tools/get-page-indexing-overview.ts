import { z } from "zod";
import { IndexingService } from "@/server/features/gsc/indexing/IndexingService";
import { ProjectService } from "@/server/features/projects/services/ProjectService";
import { type ToolContext } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { formatMcpTable } from "@/server/mcp/table";
import { buildDashboardUrl } from "@/server/mcp/urls";

const inputSchema = {} as const;

type Row = {
  projectId: string;
  project: string;
  site: string | null;
  connected: boolean;
  indexed: number;
  notIndexed: number;
  notInspected: number;
  known: number;
  topReasons: string;
  lastCheck: string;
  note: string | null;
};

const when = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 16).replace("T", " ") : "never";

/** One project's row: its Page indexing totals and why pages aren't indexed. */
async function projectRow(
  context: ToolContext,
  project: { id: string; name: string; domain: string | null },
): Promise<Row> {
  const base = {
    projectId: project.id,
    project: project.domain ?? project.name,
  };
  const report = await IndexingService.getReport({
    projectId: project.id,
    organizationId: context.auth.organizationId,
  });
  if (!report.connected) {
    return {
      ...base,
      site: null,
      connected: false,
      indexed: 0,
      notIndexed: 0,
      notInspected: 0,
      known: 0,
      topReasons: "",
      lastCheck: "never",
      note: "Search Console not connected",
    };
  }
  const t = report.totals;
  const run = report.lastRun;
  return {
    ...base,
    site: report.siteUrl,
    connected: true,
    indexed: t.indexed,
    notIndexed: t.notIndexed,
    notInspected: t.unchecked,
    known: t.known,
    topReasons: report.reasons
      .filter((reason) => reason.status === "not_indexed")
      .slice(0, 3)
      .map((reason) => `${reason.coverageState} ${reason.pages}`)
      .join("; "),
    lastCheck: run
      ? `${run.status}${report.runProgress ? ` (${report.runProgress.done}/${report.runProgress.total})` : ""}, ${when(run.completedAt ?? run.startedAt)}`
      : "never",
    note: run?.status === "failed" ? run.errorMessage : null,
  };
}

export const getPageIndexingOverviewTool = {
  name: "get_page_indexing_overview",
  config: {
    title: "Get page indexing for every site (Search Console)",
    description:
      "Search Console's Page indexing for every project at once: for each website, Indexed, Not indexed and Not inspected yet page counts, the top reasons pages aren't indexed, and when its last check ran (or why it failed, e.g. an expired Google sign-in). Checks run on their own once a day. Use it to see all sites' indexing without picking a project; use get_page_indexing with a projectId for one site's full report and page lists, and run_page_indexing_check to start checks now. Uses no credits.",
    inputSchema,
    outputSchema: z.looseObject({
      sites: z.array(z.looseObject({ projectId: z.string() })),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: async (_args: Record<string, never>, context: ToolContext) => {
    const projects = await ProjectService.listProjects(context.auth);
    const rows = await Promise.all(
      projects.map((project) => projectRow(context, project)),
    );
    const connected = rows.filter((row) => row.connected);
    const sum = (pick: (row: Row) => number) =>
      connected.reduce((total, row) => total + pick(row), 0);
    const lines = [
      `# Page indexing · ${connected.length} of ${rows.length} projects connected to Search Console`,
      `All sites: Indexed ${sum((r) => r.indexed)} · Not indexed ${sum((r) => r.notIndexed)} · Not inspected yet ${sum((r) => r.notInspected)} (of ${sum((r) => r.known)} known pages)`,
      "",
      formatMcpTable(rows, [
        { header: "site", value: (r) => r.project },
        { header: "indexed", value: (r) => (r.connected ? r.indexed : "") },
        {
          header: "not indexed",
          value: (r) => (r.connected ? r.notIndexed : ""),
        },
        {
          header: "not inspected",
          value: (r) => (r.connected ? r.notInspected : ""),
        },
        { header: "top reasons not indexed", value: (r) => r.topReasons },
        { header: "last check", value: (r) => r.lastCheck },
        { header: "note", value: (r) => r.note },
        { header: "projectId", value: (r) => r.projectId },
      ]),
    ];
    return mcpResponse({
      text: lines.join("\n"),
      meta: { url: buildDashboardUrl(context.auth.baseUrl, "/") },
      structuredContent: { sites: rows },
    });
  },
};
