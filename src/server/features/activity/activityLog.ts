import type { CallToolResult } from "@modelcontextprotocol/server";
import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { projectActivityLog } from "@/db/schema";
import type { ToolContext } from "@/server/mcp/context";

// The project's change log: every successful call to a tool that changes
// something (below) is written here with who made it and what it did, so an
// agent can read the last changes before it acts. Read-only and research
// tools are not logged, even when they spend credits.
const CHANGE_TOOLS = new Set([
  "add_rank_tracking_keywords",
  "complete_ai_research_setup",
  "create_project",
  "create_rank_tracker",
  "delete_report",
  "delete_report_template",
  "delete_site_audit",
  "pin_rank_tracking_keywords",
  "remove_rank_tracking_keywords",
  "remove_saved_keywords",
  "run_ai_visibility_check",
  "run_rank_tracker",
  "run_page_indexing_check",
  "run_site_audit",
  "save_ai_visibility_tracker",
  "save_keywords",
  "save_project_website_setup",
  "save_report",
  "save_report_template",
  "set_ai_visibility_schedule",
  "set_google_analytics_property",
  "set_report_sharing",
  "set_search_console_site",
  "submit_indexnow_urls",
  "update_ai_research_keywords",
  "update_project_context",
]);

const KEEP_DAYS = 180;

const createdProjectSchema = z.object({
  projectId: z.string().optional(),
  meta: z.object({ projectId: z.string().optional() }).optional(),
});
const MAX_SUMMARY = 600;

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function describeValue(value: unknown): string {
  if (typeof value === "string") return `"${clip(value, 80)}"`;
  if (Array.isArray(value)) {
    const shown = value.slice(0, 5).map(describeValue).join(", ");
    const more = value.length > 5 ? ` (+${value.length - 5} more)` : "";
    return `[${shown}${more}]`;
  }
  if (typeof value === "object" && value !== null) {
    return clip(JSON.stringify(value), 80);
  }
  return String(value);
}

/** "Saved 12 keywords. — keywords=[…], tags=[…]" from the call and its result. */
function summarize(args: unknown, result: CallToolResult) {
  const firstLine =
    result.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .split("\n")
      .map((line) => line.replace(/^#+\s*/, "").trim())
      .find((line) => line.length > 0) ?? "";
  const argText =
    typeof args === "object" && args !== null
      ? Object.entries(args)
          .filter(([key, value]) => key !== "projectId" && value !== undefined)
          .map(([key, value]) => `${key}=${describeValue(value)}`)
          .join(", ")
      : "";
  return clip(
    [clip(firstLine, 200), argText].filter(Boolean).join(" — "),
    MAX_SUMMARY,
  );
}

function projectIdOf(args: unknown, result: CallToolResult) {
  const fromArgs =
    typeof args === "object" && args !== null && "projectId" in args
      ? args.projectId
      : undefined;
  if (typeof fromArgs === "string") return fromArgs;
  // create_project has no projectId argument: it returns the new one.
  const parsed = createdProjectSchema.safeParse(result.structuredContent);
  if (!parsed.success) return undefined;
  return parsed.data.meta?.projectId ?? parsed.data.projectId;
}

/** Log a successful tool call if it changed something. Never throws. */
export async function recordToolActivity(
  toolName: string,
  args: unknown,
  result: CallToolResult,
  context: ToolContext,
) {
  if (!CHANGE_TOOLS.has(toolName)) return;
  const projectId = projectIdOf(args, result);
  if (!projectId) return;
  const { auth } = context;
  try {
    await db.insert(projectActivityLog).values({
      id: crypto.randomUUID(),
      organizationId: auth.organizationId,
      projectId,
      userId: auth.userId,
      actor:
        auth.clientLabel ?? (context.turnId ? "OpenSEO agent" : "MCP client"),
      tool: toolName,
      summary: summarize(args, result),
      createdAt: new Date().toISOString(),
    });
    const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
    await db
      .delete(projectActivityLog)
      .where(
        and(
          eq(projectActivityLog.projectId, projectId),
          lt(projectActivityLog.createdAt, cutoff),
        ),
      );
  } catch (error) {
    // The change itself succeeded; a missing log line must not undo it.
    console.error("activity-log.write-failed", { tool: toolName, error });
  }
}

/** The project's latest changes, newest first. */
export async function listProjectActivity(
  scope: { projectId: string; organizationId: string },
  limit: number,
) {
  return db
    .select({
      createdAt: projectActivityLog.createdAt,
      actor: projectActivityLog.actor,
      tool: projectActivityLog.tool,
      summary: projectActivityLog.summary,
    })
    .from(projectActivityLog)
    .where(
      and(
        eq(projectActivityLog.projectId, scope.projectId),
        eq(projectActivityLog.organizationId, scope.organizationId),
      ),
    )
    .orderBy(desc(projectActivityLog.createdAt))
    .limit(limit);
}
