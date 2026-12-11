import { z } from "zod";
import { listProjectActivity } from "@/server/features/activity/activityLog";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";

const inputSchema = {
  projectId: projectIdSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("Changes to return, newest first. Defaults to 30."),
} as const;

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

export const getActivityLogTool = {
  name: "get_activity_log",
  config: {
    title: "Get activity log",
    description:
      "Read the project's change log: every change an AI agent made through OpenSEO's tools (keywords saved or removed, project context edited, audits and rank checks started, trackers, reports and settings saved, URLs submitted), newest first, with when, which client made it, the tool, and what it did. Logged automatically; read-only research is not logged. Check it before making changes so you don't repeat or undo the last agent's work. get_project_context already shows the last 5. Uses no credits.",
    inputSchema,
    outputSchema: z.looseObject({
      changes: z.array(
        z.looseObject({
          createdAt: z.string(),
          actor: z.string(),
          tool: z.string(),
          summary: z.string(),
        }),
      ),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const changes = await listProjectActivity(
      {
        projectId: args.projectId,
        organizationId: context.auth.organizationId,
      },
      args.limit ?? 30,
    );
    const lines = [
      `# Activity log (${changes.length === 0 ? "no changes logged yet" : `last ${changes.length}, newest first`})`,
      ...changes.map(
        (change) =>
          `- ${change.createdAt.slice(0, 16).replace("T", " ")} UTC · ${change.actor} · ${change.tool}: ${change.summary}`,
      ),
    ];
    return mcpResponse({
      text: lines.join("\n"),
      meta: buildProjectMeta(context, args.projectId, `/p/${args.projectId}`),
      structuredContent: { changes },
    });
  }),
};
