import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { WebVitalsService } from "@/server/features/web-vitals/WebVitalsService";
import { requireProjectContext } from "@/serverFunctions/middleware";

const projectSchema = z.object({ projectId: z.string().min(1) });

export const getWebVitals = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(projectSchema)
  .handler(async ({ context }) => WebVitalsService.getOverview(context));

export const runWebVitalsNow = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectSchema)
  .handler(async ({ context }) => WebVitalsService.runNow(context));

export const addWebVitalsPage = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectSchema.extend({ url: z.string().min(1).max(2048) }))
  .handler(async ({ data, context }) =>
    WebVitalsService.addPage(context, data.url),
  );

export const removeWebVitalsPage = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectSchema.extend({ pageId: z.string().min(1) }))
  .handler(async ({ data, context }) =>
    WebVitalsService.removePage(context, data.pageId),
  );
