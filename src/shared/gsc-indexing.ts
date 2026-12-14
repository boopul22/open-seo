// Page indexing: how the URL Inspection API's coverage states map onto
// Search Console's Page indexing report, plus a plain explanation and fix for
// each reason. Shared by the server (grouping, MCP text) and the page.

export const INDEXING_STATUSES = [
  "indexed",
  "not_indexed",
  "unchecked",
  "error",
] as const;

export type IndexingStatus = (typeof INDEXING_STATUSES)[number];

// Search Console's words for each status. The last two are OpenSEO's own:
// Google's report has no page it hasn't inspected.
export const INDEXING_STATUS_LABEL: Record<IndexingStatus, string> = {
  indexed: "Indexed",
  not_indexed: "Not indexed",
  unchecked: "Not inspected yet",
  error: "Inspection failed",
};

// URL Inspection's values, as Search Console's inspection page words them.
const VERDICT_LABEL: Record<string, string> = {
  PASS: "URL is on Google",
  PARTIAL: "URL is on Google, but has issues",
  FAIL: "URL is not on Google",
  NEUTRAL: "URL is not on Google",
};
const CRAWLED_AS_LABEL: Record<string, string> = {
  MOBILE: "Googlebot smartphone",
  DESKTOP: "Googlebot desktop",
};
// "Crawl allowed?"
const ROBOTS_TXT_LABEL: Record<string, string> = {
  ALLOWED: "Yes",
  DISALLOWED: "No: blocked by robots.txt",
};
// "Indexing allowed?"
const INDEXING_STATE_LABEL: Record<string, string> = {
  INDEXING_ALLOWED: "Yes",
  BLOCKED_BY_META_TAG: "No: 'noindex' detected in 'robots' meta tag",
  BLOCKED_BY_HTTP_HEADER:
    "No: 'noindex' detected in 'X-Robots-Tag' http header",
  BLOCKED_BY_ROBOTS_TXT: "No: blocked by robots.txt",
};
// "Page fetch"
const PAGE_FETCH_LABEL: Record<string, string> = {
  SUCCESSFUL: "Successful",
  SOFT_404: "Failed: Soft 404",
  BLOCKED_ROBOTS_TXT: "Failed: Blocked by robots.txt",
  NOT_FOUND: "Failed: Not found (404)",
  ACCESS_DENIED: "Failed: Blocked due to unauthorized request (401)",
  SERVER_ERROR: "Failed: Server error (5xx)",
  REDIRECT_ERROR: "Failed: Redirect error",
  ACCESS_FORBIDDEN: "Failed: Blocked due to access forbidden (403)",
  BLOCKED_4XX: "Failed: Blocked due to other 4xx issue",
  INTERNAL_CRAWL_ERROR: "Failed: Internal error",
  INVALID_URL: "Failed: Invalid URL",
};
// Enhancement (rich result) issues: Search Console's two severities.
const SEVERITY_LABEL: Record<string, string> = {
  ERROR: "Critical",
  WARNING: "Non-critical",
};
const SITEMAP_TYPE_LABEL: Record<string, string> = {
  sitemap: "Sitemap",
  rssFeed: "RSS",
  atomFeed: "Atom",
  urlList: "Text",
  patternSitemap: "Sitemap",
  notSitemap: "Not a sitemap",
};

const GSC_LABELS = {
  verdict: VERDICT_LABEL,
  crawledAs: CRAWLED_AS_LABEL,
  robotsTxt: ROBOTS_TXT_LABEL,
  indexingState: INDEXING_STATE_LABEL,
  pageFetch: PAGE_FETCH_LABEL,
  severity: SEVERITY_LABEL,
  sitemapType: SITEMAP_TYPE_LABEL,
};

/**
 * A URL Inspection value as Search Console shows it ("N/A" when Google
 * reported none, like its own inspection page).
 */
export function gscLabel(
  kind: keyof typeof GSC_LABELS,
  value: string | null | undefined,
): string {
  if (!value || value.endsWith("UNSPECIFIED")) return "N/A";
  return GSC_LABELS[kind][value] ?? value;
}

/** Search Console's Sitemaps report status. */
export function sitemapStatus(sitemap: {
  isPending: boolean;
  errors: number;
  lastDownloaded: string | null;
}): string {
  if (sitemap.isPending) return "Pending";
  if (sitemap.errors > 0) return "Has errors";
  if (!sitemap.lastDownloaded) return "Couldn't fetch";
  return "Success";
}

export type ReasonSource = "Website" | "Google systems";

type ReasonInfo = {
  status: "indexed" | "not_indexed";
  source: ReasonSource;
  // Indexed, but Search Console lists it under "Improve page appearance".
  appearance?: boolean;
  meaning: string;
  fix: string;
};

// Keyed by a normalized coverage state (see reasonKey): Google writes some
// with curly quotes in the report and straight ones in the API.
const REASONS: Record<string, ReasonInfo> = {
  "submitted and indexed": {
    status: "indexed",
    source: "Website",
    meaning: "In your sitemap and in Google's index.",
    fix: "Nothing to fix.",
  },
  "indexed, not submitted in sitemap": {
    status: "indexed",
    source: "Website",
    meaning: "In Google's index, but not listed in any sitemap Google read.",
    fix: "Add the page to your sitemap if you want it indexed, so Google rechecks it when it changes.",
  },
  "indexed, though blocked by robots.txt": {
    status: "indexed",
    source: "Website",
    appearance: true,
    meaning:
      "Indexed from links alone: robots.txt stops Google reading the page, so its result shows no description.",
    fix: "To keep it out of Google, allow crawling and add a noindex tag. To show it properly, remove the robots.txt rule.",
  },
  "page indexed without content": {
    status: "indexed",
    source: "Website",
    appearance: true,
    meaning:
      "Indexed, but Google couldn't read any content (cloaking, an unreadable format or a blocked render).",
    fix: "Run a live test in Search Console and make sure Googlebot gets the same HTML visitors do.",
  },
  "excluded by 'noindex' tag": {
    status: "not_indexed",
    source: "Website",
    meaning:
      "The page tells Google not to index it (meta robots or X-Robots-Tag).",
    fix: "Intentional for tags, filters and thank-you pages. If the page should rank, remove the noindex and request indexing.",
  },
  "page with redirect": {
    status: "not_indexed",
    source: "Website",
    meaning: "The URL redirects; Google indexes the target instead.",
    fix: "Usually fine. Remove redirected URLs from your sitemap and internal links so they point at the final URL.",
  },
  "alternate page with proper canonical tag": {
    status: "not_indexed",
    source: "Website",
    meaning:
      "A duplicate (AMP, a parameter or mobile version) that points to its canonical, which Google indexed.",
    fix: "Nothing to fix unless this should be the main version; then move the canonical to it.",
  },
  "not found (404)": {
    status: "not_indexed",
    source: "Website",
    meaning: "The URL returns 404.",
    fix: "Redirect it to the closest live page if it had links or traffic, and drop it from sitemaps and internal links.",
  },
  "soft 404": {
    status: "not_indexed",
    source: "Website",
    meaning:
      "The page returns 200 but looks empty or like an error page to Google.",
    fix: "Add real content, or return a real 404/410, or redirect it.",
  },
  "blocked by robots.txt": {
    status: "not_indexed",
    source: "Website",
    meaning: "robots.txt stops Googlebot crawling the URL.",
    fix: "If the page should be indexed, remove the Disallow rule that matches it.",
  },
  "blocked due to access forbidden (403)": {
    status: "not_indexed",
    source: "Website",
    meaning: "The server answered Googlebot with 403 Forbidden.",
    fix: "Allow Googlebot through your firewall, CDN bot rules or login wall if the page should be public.",
  },
  "blocked due to unauthorized request (401)": {
    status: "not_indexed",
    source: "Website",
    meaning: "The page needs a login (401).",
    fix: "Fine for private pages. Remove them from sitemaps and public links.",
  },
  "blocked due to other 4xx issue": {
    status: "not_indexed",
    source: "Website",
    meaning: "The server returned a 4xx code other than 401, 403 or 404.",
    fix: "Check the response code the URL returns and fix or redirect it.",
  },
  "server error (5xx)": {
    status: "not_indexed",
    source: "Website",
    meaning: "The server failed (5xx) when Google tried to crawl.",
    fix: "Check server logs and uptime around the last crawl time, then request indexing.",
  },
  "redirect error": {
    status: "not_indexed",
    source: "Website",
    meaning:
      "The redirect is broken: a loop, a chain that's too long, an empty or overlong URL.",
    fix: "Make the URL redirect once, straight to a live 200 page.",
  },
  "blocked by page removal tool": {
    status: "not_indexed",
    source: "Website",
    meaning: "A removal request in Search Console is hiding the page.",
    fix: "Cancel the removal in Search Console if the page should come back.",
  },
  "crawled - currently not indexed": {
    status: "not_indexed",
    source: "Google systems",
    meaning: "Google crawled the page and chose not to index it, for now.",
    fix: "Usually a quality or duplication signal: make the page more useful and distinct, and link to it from strong pages.",
  },
  "discovered - currently not indexed": {
    status: "not_indexed",
    source: "Google systems",
    meaning: "Google knows the URL but hasn't crawled it yet.",
    fix: "Often crawl budget or weak internal linking: link to it from pages Google crawls often, and keep the sitemap clean.",
  },
  "duplicate, google chose different canonical than user": {
    status: "not_indexed",
    source: "Google systems",
    meaning:
      "You marked this page canonical, but Google picked another URL as the main version.",
    fix: "Compare the two pages. Make this one clearly distinct, or point its canonical to Google's choice.",
  },
  "duplicate without user-selected canonical": {
    status: "not_indexed",
    source: "Google systems",
    meaning:
      "A duplicate of another page with no canonical tag; Google picked the other one.",
    fix: "Add a canonical tag pointing to the version you want indexed.",
  },
  "duplicate, submitted url not selected as canonical": {
    status: "not_indexed",
    source: "Google systems",
    meaning:
      "In your sitemap, but Google treats another URL as the main version.",
    fix: "List only canonical URLs in the sitemap, or set this page's canonical explicitly.",
  },
  // Search Console counts these under "Why pages aren't indexed".
  "url is unknown to google": {
    status: "not_indexed",
    source: "Google systems",
    meaning: "Google has never seen this URL.",
    fix: "Link to it from crawled pages, add it to your sitemap, or request indexing in Search Console.",
  },
};

// The help page's wording for some reasons differs from the report's.
const ALIASES: Record<string, string> = {
  "url blocked by robots.txt": "blocked by robots.txt",
  "submitted url blocked by robots.txt": "blocked by robots.txt",
  "url marked 'noindex'": "excluded by 'noindex' tag",
  "submitted url marked 'noindex'": "excluded by 'noindex' tag",
  "url blocked due to other 4xx issue": "blocked due to other 4xx issue",
  "submitted url not found (404)": "not found (404)",
  "submitted url seems to be a soft 404": "soft 404",
};

export function reasonKey(coverageState: string): string {
  return coverageState
    .replace(/[‘’`]/g, "'")
    .replace(/[–—]/g, "-")
    .trim()
    .toLowerCase();
}

/** What Google's coverage state means, or null for one not listed here. */
export function reasonInfo(coverageState: string): ReasonInfo | null {
  const key = reasonKey(coverageState);
  return REASONS[ALIASES[key] ?? key] ?? null;
}

/** Indexed or not, from the coverage state, else the inspection verdict. */
export function indexingStatus(row: {
  coverageState: string | null;
  verdict: string | null;
  inspectedAt: string | null;
  inspectError: string | null;
}): IndexingStatus {
  if (!row.inspectedAt) return "unchecked";
  if (!row.coverageState) return row.inspectError ? "error" : "unchecked";
  const info = reasonInfo(row.coverageState);
  if (info) return info.status;
  return row.verdict === "PASS" || row.verdict === "PARTIAL"
    ? "indexed"
    : "not_indexed";
}

/** "Website" or "Google systems", as Search Console's report labels it. */
export function reasonSource(coverageState: string): ReasonSource {
  return reasonInfo(coverageState)?.source ?? "Website";
}

/**
 * Whether a URL belongs to a Search Console property: a URL-prefix property
 * ("https://example.com/") holds the URLs under it, a domain property
 * ("sc-domain:example.com") every scheme and subdomain of the domain.
 */
export function urlInProperty(siteUrl: string, url: string): boolean {
  if (siteUrl.startsWith("sc-domain:")) {
    const domain = siteUrl.slice("sc-domain:".length).toLowerCase();
    try {
      const { protocol, hostname } = new URL(url);
      if (protocol !== "http:" && protocol !== "https:") return false;
      const host = hostname.toLowerCase();
      return host === domain || host.endsWith(`.${domain}`);
    } catch {
      return false;
    }
  }
  return url.startsWith(siteUrl);
}

/** Search Console's own Page indexing report for the property. */
export function searchConsoleIndexingUrl(siteUrl: string): string {
  return `https://search.google.com/search-console/index?resource_id=${encodeURIComponent(siteUrl)}`;
}

// The two ways Google stops answering for a property. The app's banner
// carries the Reconnect button.
const RECONNECT = "Reconnect Google to restore it.";
export const GSC_GRANT_EXPIRED_MESSAGE = `Google stopped accepting OpenSEO's access for this Google account (the sign-in expired or was revoked). ${RECONNECT}`;
export const GSC_ACCESS_DENIED_MESSAGE = `Search Console denied access to this property: the connected Google account may have lost permission for it. ${RECONNECT}`;
