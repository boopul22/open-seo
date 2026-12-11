import { useQuery } from "@tanstack/react-query";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react";
import { DashPanel } from "@/client/features/dashboard/parts";
import { formatRelativeTime } from "@/client/lib/relative-time";
import { getProjectActivity } from "@/serverFunctions/activity";

const icon = (
  <ClockCounterClockwiseIcon className="o-dash-src-ic" aria-hidden />
);

/** The overview's change log: the last changes AI agents made to the project. */
export function ActivityCard({ projectId }: { projectId: string }) {
  const { data } = useQuery({
    queryKey: ["projectActivity", projectId],
    queryFn: () => getProjectActivity({ data: { projectId } }),
  });
  if (!data) return null;
  return (
    <DashPanel
      id="activity"
      title="Recent changes"
      icon={icon}
      meta="By AI agents"
    >
      {data.length === 0 ? (
        <p className="o-activity-empty">
          No changes yet. When an AI agent saves keywords, edits the project
          context, starts an audit or saves a report, it shows here.
        </p>
      ) : (
        <ul className="o-activity">
          {data.map((change) => (
            <li key={`${change.createdAt}-${change.tool}`}>
              <span className="o-activity-head">
                <strong>{change.tool.replaceAll("_", " ")}</strong>
                <span>
                  {change.actor} · {formatRelativeTime(change.createdAt)}
                </span>
              </span>
              <span className="o-activity-summary">{change.summary}</span>
            </li>
          ))}
        </ul>
      )}
    </DashPanel>
  );
}
