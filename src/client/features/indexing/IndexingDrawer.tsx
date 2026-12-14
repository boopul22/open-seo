import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowSquareOutIcon, WarningIcon, XIcon } from "@phosphor-icons/react";
import {
  Btn,
  SectionMessage,
  Spinner,
  fmtInt,
} from "@/client/components/optic";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/client/components/ui/sheet";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { inspectIndexingUrlNow } from "@/serverFunctions/gscIndexing";
import { gscLabel, INDEXING_STATUS_LABEL } from "@/shared/gsc-indexing";
import { safeHttpUrl } from "@/shared/safe-url";
import { StatusPill } from "./IndexingPages";
import {
  indexingUrlOptions,
  shortDate,
  type UrlDetail,
} from "./indexingQueries";

const LIST_PREVIEW = 10;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ix-field">
      <dt>{label}</dt>
      <dd>{children ?? "—"}</dd>
    </div>
  );
}

function Link({ url }: { url: string | null }) {
  const safe = safeHttpUrl(url);
  if (!url) return <>N/A</>;
  if (!safe) return <>{url}</>;
  return (
    <a href={safe} target="_blank" rel="noreferrer" className="ix-url">
      {url}
    </a>
  );
}

function UrlList({ urls }: { urls: string[] }) {
  const [all, setAll] = useState(false);
  if (urls.length === 0) return <>N/A</>;
  const shown = all ? urls : urls.slice(0, LIST_PREVIEW);
  return (
    <ul className="ix-url-list">
      {shown.map((url) => (
        <li key={url}>
          <Link url={url} />
        </li>
      ))}
      {urls.length > LIST_PREVIEW && !all ? (
        <li>
          <button
            type="button"
            className="ix-link"
            onClick={() => setAll(true)}
          >
            Show all {fmtInt(urls.length)}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function Detail({
  projectId,
  detail,
}: {
  projectId: string;
  detail: UrlDetail;
}) {
  const queryClient = useQueryClient();
  const inspect = useMutation({
    mutationFn: () =>
      inspectIndexingUrlNow({ data: { projectId, urlId: detail.id } }),
    onSuccess: (outcome) => {
      if (!outcome.ok) return;
      queryClient.setQueryData(
        indexingUrlOptions(projectId, detail.id).queryKey,
        outcome.detail,
      );
      void queryClient.invalidateQueries({
        queryKey: ["gscIndexing", projectId],
      });
    },
    meta: { errorToast: false },
  });
  const mismatch =
    detail.googleCanonical &&
    detail.userCanonical &&
    detail.googleCanonical !== detail.userCanonical;
  const inspectionLink = safeHttpUrl(detail.inspectionLink);
  return (
    <div className="ix-drawer-body">
      <section className="ix-drawer-section">
        <div className="ix-drawer-status">
          <StatusPill status={detail.status} />
          {detail.verdict ? (
            <span className="ix-dim">
              {gscLabel("verdict", detail.verdict)}
            </span>
          ) : null}
          {detail.source ? (
            <span className="ix-dim">Source: {detail.source}</span>
          ) : null}
        </div>
        <h3 className="ix-drawer-reason">
          {detail.coverageState ??
            (detail.inspectError
              ? INDEXING_STATUS_LABEL.error
              : INDEXING_STATUS_LABEL.unchecked)}
        </h3>
        {detail.reason ? (
          <>
            <p>{detail.reason.meaning}</p>
            <p>
              <b>Fix:</b> {detail.reason.fix}
            </p>
          </>
        ) : null}
        {detail.inspectError ? (
          <p className="ix-bad">{detail.inspectError}</p>
        ) : null}
        {detail.previousCoverageState ? (
          <p className="ix-dim">
            Was "{detail.previousCoverageState}" until{" "}
            {shortDate(detail.coverageChangedAt)}.
          </p>
        ) : null}
        <div className="ix-drawer-actions">
          <Btn pending={inspect.isPending} onClick={() => inspect.mutate()}>
            Inspect URL
          </Btn>
          {inspectionLink ? (
            <a
              className="o-btn o-btn-quiet"
              href={inspectionLink}
              target="_blank"
              rel="noreferrer"
            >
              Open URL Inspection
              <ArrowSquareOutIcon aria-hidden />
            </a>
          ) : null}
        </div>
        {inspect.isError || inspect.data?.ok === false ? (
          <p className="ix-bad" role="alert">
            {inspect.data && !inspect.data.ok
              ? inspect.data.message
              : getStandardErrorMessage(
                  inspect.error,
                  "Could not inspect the page.",
                )}
          </p>
        ) : null}
      </section>

      <section className="ix-drawer-section">
        <h4>Discovery</h4>
        <dl className="ix-fields ix-fields-wide">
          <Field label="Sitemaps">
            <UrlList urls={detail.sitemaps} />
          </Field>
          <Field label="Referring page">
            <UrlList urls={detail.referringUrls} />
          </Field>
        </dl>
      </section>

      <section className="ix-drawer-section">
        <h4>Crawl</h4>
        <dl className="ix-fields">
          <Field label="Last crawl">
            {detail.lastCrawlTime
              ? new Date(detail.lastCrawlTime).toLocaleString()
              : "N/A"}
          </Field>
          <Field label="Crawled as">
            {gscLabel("crawledAs", detail.crawledAs)}
          </Field>
          <Field label="Crawl allowed?">
            {gscLabel("robotsTxt", detail.robotsTxtState)}
          </Field>
          <Field label="Page fetch">
            {gscLabel("pageFetch", detail.pageFetchState)}
          </Field>
          <Field label="Indexing allowed?">
            {gscLabel("indexingState", detail.indexingState)}
          </Field>
        </dl>
      </section>

      <section className="ix-drawer-section">
        <h4>
          Indexing
          {mismatch ? <span className="ix-flag">Canonicals differ</span> : null}
        </h4>
        <dl className="ix-fields ix-fields-wide">
          <Field label="User-declared canonical">
            <Link url={detail.userCanonical} />
          </Field>
          <Field label="Google-selected canonical">
            <Link url={detail.googleCanonical} />
          </Field>
        </dl>
      </section>

      <section className="ix-drawer-section">
        <h4>Performance, last 90 days</h4>
        <dl className="ix-fields">
          <Field label="Total clicks">{fmtInt(detail.clicks)}</Field>
          <Field label="Total impressions">{fmtInt(detail.impressions)}</Field>
          <Field label="Submitted in a sitemap">
            {detail.inSitemap ? "Yes" : "No"}
          </Field>
        </dl>
      </section>

      <section className="ix-drawer-section">
        <h4>Enhancements</h4>
        {detail.richResults.length === 0 ? (
          <p className="ix-dim">
            {detail.richResultsVerdict
              ? gscLabel("verdict", detail.richResultsVerdict)
              : "No enhancements detected"}
          </p>
        ) : (
          <ul className="ix-rich">
            {detail.richResults.map((item) => (
              <li
                key={`${item.type}|${item.severity}|${item.message}`}
                className={item.severity === "ERROR" ? "ix-bad" : undefined}
              >
                <b>{item.type}</b>
                {item.message
                  ? ` · ${gscLabel("severity", item.severity)}: ${item.message}`
                  : " · Valid"}
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail.amp ? (
        <section className="ix-drawer-section">
          <h4>AMP</h4>
          <dl className="ix-fields ix-fields-wide">
            <Field label="AMP page">
              <Link url={detail.amp.ampUrl ?? null} />
            </Field>
            <Field label="Verdict">
              {gscLabel("verdict", detail.amp.verdict)}
            </Field>
            <Field label="Issues">
              {(detail.amp.issues ?? [])
                .map((issue) => issue.issueMessage)
                .filter(Boolean)
                .join("; ") || "None"}
            </Field>
          </dl>
        </section>
      ) : null}

      <p className="ix-dim ix-drawer-foot">
        First seen {shortDate(detail.firstSeenAt)} · Inspected{" "}
        {shortDate(detail.inspectedAt)}
      </p>
    </div>
  );
}

/** One page: everything URL Inspection returned for it. */
export function IndexingDrawer({
  projectId,
  urlId,
  onClose,
}: {
  projectId: string;
  urlId: string | null;
  onClose: () => void;
}) {
  const focusRef = useRef<HTMLDivElement>(null);
  // The last page stays in the drawer while it slides closed.
  const [last, setLast] = useState(urlId);
  if (urlId && urlId !== last) setLast(urlId);
  const shown = urlId ?? last;
  const query = useQuery({
    ...indexingUrlOptions(projectId, shown ?? ""),
    enabled: Boolean(shown),
  });
  const detail = query.data;
  return (
    <Sheet
      open={urlId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        showCloseButton={false}
        initialFocus={focusRef}
        className="ix-drawer o-thick"
      >
        <div ref={focusRef} tabIndex={-1} className="ix-drawer-focus" />
        <header className="ix-drawer-head">
          <div className="ix-drawer-nav">
            <SheetDescription className="ix-eyebrow">Page</SheetDescription>
            <SheetClose
              render={
                <button
                  type="button"
                  className="o-btn o-btn-quiet o-sm o-icon-btn"
                  aria-label="Close"
                />
              }
            >
              <XIcon aria-hidden />
            </SheetClose>
          </div>
          <SheetTitle className="ix-drawer-title">
            {detail ? <Link url={detail.url} /> : "Loading…"}
          </SheetTitle>
        </header>
        {query.isPending ? (
          <SectionMessage title="Loading the page" compact>
            <Spinner size="xs" />
          </SectionMessage>
        ) : query.isError || !detail ? (
          <SectionMessage
            icon={WarningIcon}
            tone="bad"
            title="Couldn't load the page"
          >
            {getStandardErrorMessage(query.error, "Something went wrong.")}
          </SectionMessage>
        ) : (
          <Detail key={detail.id} projectId={projectId} detail={detail} />
        )}
      </SheetContent>
    </Sheet>
  );
}
