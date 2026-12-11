import { CheckCircleIcon } from "@phosphor-icons/react";
import { Panel, PanelHead, SectionMessage } from "@/client/components/optic";
import { formatMetricValue } from "@/shared/web-vitals";
import { shortUrl } from "./WebVitalsParts";
import type { Device, Overview } from "./webVitalsQueries";

/* The fixes PageSpeed Insights suggests most often across the site's pages. */

export function FixesPanel({
  overview,
  device,
}: {
  overview: Overview;
  device: Device;
}) {
  const fixes = overview.fixes[device];
  return (
    <Panel labelledBy="wv-fixes">
      <PanelHead
        id="wv-fixes"
        title="Most common fixes"
        count={fixes.length || undefined}
      />
      {fixes.length === 0 ? (
        <SectionMessage
          icon={CheckCircleIcon}
          title="Nothing to fix"
          compact
          divider
        >
          PageSpeed Insights found no speed improvements on {device}.
        </SectionMessage>
      ) : (
        <ol className="o-wv-fixes">
          {fixes.map((fix) => (
            <li key={fix.auditId}>
              <div className="o-wv-fix-main">
                <span className="o-wv-fix-title">{fix.title}</span>
                <span className="o-wv-fix-pages" title={fix.exampleUrl}>
                  {fix.pages === 1
                    ? shortUrl(fix.exampleUrl)
                    : `${fix.pages} pages`}
                </span>
              </div>
              <span className="o-wv-fix-save o-tnum">
                {fix.savingsMs > 0
                  ? `up to ~${formatMetricValue("lcp", fix.savingsMs)}`
                  : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
