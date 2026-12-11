import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { listProjectActivity } from "@/server/features/activity/activityLog";
import { requireProjectContext } from "@/serverFunctions/middleware";

export const getProjectActivity = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(z.object({ projectId: z.string().min(1) }))
  .handler(async ({ context }) => listProjectActivity(context, 8));
