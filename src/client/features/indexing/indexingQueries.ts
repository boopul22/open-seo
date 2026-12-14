import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
  getIndexingReport,
  getIndexingUrl,
  listIndexingUrls,
  listSearchConsoleSitemaps,
} from "@/serverFunctions/gscIndexing";
import type { IndexingStatus } from "@/shared/gsc-indexing";

export type IndexingReport = Extract<
  Awaited<ReturnType<typeof getIndexingReport>>,
  { connected: true }
>;
export type Reason = IndexingReport["reasons"][number];
export type UrlPage = Awaited<ReturnType<typeof listIndexingUrls>>;
export type UrlRow = UrlPage["rows"][number];
export type UrlDetail = Awaited<ReturnType<typeof getIndexingUrl>>;
export type Sitemap = Extract<
  Awaited<ReturnType<typeof listSearchConsoleSitemaps>>,
  { ok: true }
>["sitemaps"][number];

/** What the pages table shows: one filter at a time, plus a URL search. */
export type PageFilter = {
  label?: string;
  status?: IndexingStatus;
  coverageState?: string;
  pageFetchState?: string;
  richResultType?: string;
  richIssue?: string;
  canonicalMismatch?: boolean;
  changed?: boolean;
  inSitemap?: boolean;
  withImpressions?: boolean;
};

export type PageSort =
  | "impressions"
  | "clicks"
  | "url"
  | "lastCrawlTime"
  | "inspectedAt"
  | "coverageChangedAt";

export const PAGE_SIZE = 50;

export function indexingReportOptions(projectId: string) {
  return queryOptions({
    queryKey: ["gscIndexing", projectId, "report"],
    queryFn: () => getIndexingReport({ data: { projectId } }),
    // Poll while a check runs, so counts fill in as pages are inspected.
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.connected && data.runProgress ? 15_000 : false;
    },
  });
}

export function indexingUrlsOptions(
  projectId: string,
  filter: PageFilter,
  search: string,
  sort: { field: PageSort; dir: "asc" | "desc" },
  page: number,
) {
  const { label: _label, ...where } = filter;
  return queryOptions({
    queryKey: ["gscIndexing", projectId, "urls", where, search, sort, page],
    queryFn: () =>
      listIndexingUrls({
        data: {
          projectId,
          ...where,
          search: search || undefined,
          sort: sort.field,
          dir: sort.dir,
          page,
          size: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
  });
}

export function indexingUrlOptions(projectId: string, urlId: string) {
  return queryOptions({
    queryKey: ["gscIndexing", projectId, "url", urlId],
    queryFn: () => getIndexingUrl({ data: { projectId, urlId } }),
  });
}

export function sitemapsOptions(projectId: string) {
  return queryOptions({
    queryKey: ["gscIndexing", projectId, "sitemaps"],
    queryFn: () => listSearchConsoleSitemaps({ data: { projectId } }),
    staleTime: 10 * 60_000,
  });
}

export function shortDate(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function shortDay(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** "https://example.com/a/b" → "/a/b"; other hosts keep their host. */
export function urlPath(url: string, siteHost: string | null) {
  try {
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}`;
    return siteHost && parsed.hostname === siteHost
      ? path
      : `${parsed.hostname}${path}`;
  } catch {
    return url;
  }
}
