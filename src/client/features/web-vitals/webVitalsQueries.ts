import { queryOptions } from "@tanstack/react-query";
import { getWebVitals } from "@/serverFunctions/webVitals";
import type { CruxMetric, FormFactor } from "@/shared/web-vitals";

export type Overview = Awaited<ReturnType<typeof getWebVitals>>;
export type CruxTarget = Overview["crux"][number];
export type MetricSummary = CruxTarget["metrics"][number];
export type Device = "mobile" | "desktop";

export const FORM_FACTOR: Record<Device, FormFactor> = {
  mobile: "PHONE",
  desktop: "DESKTOP",
};

export function webVitalsQueryOptions(projectId: string) {
  return queryOptions({
    queryKey: ["webVitals", projectId],
    queryFn: () => getWebVitals({ data: { projectId } }),
    // Poll while a check runs, so results fill in as they land. A full-site
    // run takes minutes to hours, so every 20 seconds is plenty.
    refetchInterval: (query) =>
      query.state.data?.runProgress ? 20_000 : false,
  });
}

/**
 * Core Web Vitals pass when LCP, INP and CLS are all good at the 75th
 * percentile. Without INP data (few interactions), LCP and CLS decide.
 */
export function coreWebVitalsAssessment(target: CruxTarget | undefined) {
  if (!target) return null;
  const core = target.metrics.filter((m) =>
    (["lcp", "inp", "cls"] as CruxMetric[]).includes(m.metric),
  );
  if (
    !core.some((m) => m.metric === "lcp") ||
    !core.some((m) => m.metric === "cls")
  )
    return null;
  return core.every((m) => m.rating === "good");
}
