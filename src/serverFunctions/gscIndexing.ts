import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { IndexingService } from "@/server/features/gsc/indexing/IndexingService";
import { INDEXING_STATUSES } from "@/shared/gsc-indexing";
import { requireProjectContext } from "@/serverFunctions/middleware";

const projectSchema = z.object({ projectId: z.string().min(1) });

export const getIndexingReport = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(projectSchema)
  .handler(async ({ context }) => IndexingService.getReport(context));

export const runIndexingCheckNow = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectSchema)
  .handler(async ({ context }) => IndexingService.runNow(context));

const urlListSchema = projectSchema.extend({
  status: z.enum(INDEXING_STATUSES).optional(),
  coverageState: z.string().max(200).optional(),
  pageFetchState: z.string().max(100).optional(),
  richResultType: z.string().max(200).optional(),
  richIssue: z.string().max(500).optional(),
  canonicalMismatch: z.boolean().optional(),
  changed: z.boolean().optional(),
  inSitemap: z.boolean().optional(),
  withImpressions: z.boolean().optional(),
  search: z.string().max(500).optional(),
  sort: z
    .enum([
      "impressions",
      "clicks",
      "url",
      "lastCrawlTime",
      "inspectedAt",
      "coverageChangedAt",
    ])
    .optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  page: z.number().int().min(1).optional(),
  size: z.number().int().min(1).max(500).optional(),
});

export const listIndexingUrls = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(urlListSchema)
  .handler(async ({ data, context }) => {
    const { projectId: _projectId, ...query } = data;
    return IndexingService.listUrls(context, query);
  });

const urlSchema = projectSchema.extend({ urlId: z.string().min(1) });

export const getIndexingUrl = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(urlSchema)
  .handler(async ({ data, context }) =>
    IndexingService.getUrl(context, data.urlId),
  );

export const inspectIndexingUrlNow = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(urlSchema)
  .handler(async ({ data, context }) =>
    IndexingService.inspectNow(context, data.urlId),
  );

export const listSearchConsoleSitemaps = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(projectSchema)
  .handler(async ({ context }) => IndexingService.listSitemaps(context));
