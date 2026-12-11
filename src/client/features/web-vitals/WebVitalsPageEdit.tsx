import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { Btn } from "@/client/components/optic";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  addWebVitalsPage,
  removeWebVitalsPage,
} from "@/serverFunctions/webVitals";
import { normalizeTrackedPageUrl } from "@/shared/web-vitals";
import type { Page } from "./WebVitalsPagesPanel";
import { webVitalsQueryOptions, type Overview } from "./webVitalsQueries";

/* Adding a page the sitemap leaves out, and removing one added by hand. */

export function RemovePage({
  projectId,
  page,
}: {
  projectId: string;
  page: Page;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (pageId: string) =>
      removeWebVitalsPage({ data: { projectId, pageId } }),
    onSettled: () =>
      void queryClient.invalidateQueries(webVitalsQueryOptions(projectId)),
  });
  if (page.source !== "manual" || !page.id) return null;
  const pageId = page.id;
  return (
    <button
      type="button"
      className="o-btn o-btn-quiet o-sm o-icon-btn"
      aria-label={`Stop checking ${page.url}`}
      title="Stop checking this page"
      onClick={() => remove.mutate(pageId)}
    >
      <TrashIcon aria-hidden />
    </button>
  );
}

/** For a page the sitemap leaves out; sitemap pages are added on their own. */
export function AddPageForm({
  projectId,
  overview,
}: {
  projectId: string;
  overview: Overview;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (url: string) => addWebVitalsPage({ data: { projectId, url } }),
    onSuccess: () => {
      setDraft("");
      void queryClient.invalidateQueries(webVitalsQueryOptions(projectId));
    },
    meta: { errorToast: false },
  });
  const submit = () => {
    if (!overview.domain) return;
    const normalized = normalizeTrackedPageUrl(overview.domain, draft);
    if ("error" in normalized) {
      setDraftError(normalized.error);
      return;
    }
    setDraftError(null);
    add.mutate(normalized.url);
  };
  return (
    <form
      className="o-wv-add"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <input
        className="o-input"
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setDraftError(null);
        }}
        placeholder={`https://${overview.domain}/page-not-in-sitemap`}
        aria-label="Page URL to check"
        aria-invalid={draftError ? true : undefined}
      />
      <Btn
        type="submit"
        icon={<PlusIcon aria-hidden />}
        pending={add.isPending}
        disabled={!draft.trim()}
      >
        Add page
      </Btn>
      {draftError || add.isError ? (
        <p className="o-wv-add-error" role="alert">
          {draftError ??
            getStandardErrorMessage(add.error, "Could not add the page.")}
        </p>
      ) : (
        <p className="o-wv-add-hint">
          Pages in the sitemap are found and checked automatically every week.
          Add a page here only if the sitemap leaves it out.
        </p>
      )}
    </form>
  );
}
