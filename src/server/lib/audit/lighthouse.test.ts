import { beforeEach, describe, expect, it, vi } from "vitest";

const createDataforseoClientMock = vi.hoisted(() => vi.fn());
const getGoogleApiKeyMock = vi.hoisted(() => vi.fn());
const fetchPsiRawMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/lib/dataforseo", () => ({
  createDataforseoClient: createDataforseoClientMock,
}));
vi.mock("@/server/features/web-vitals/webVitalsRun", () => ({
  getGoogleApiKey: getGoogleApiKeyMock,
}));
vi.mock("@/server/features/web-vitals/googleSpeedClient", () => ({
  fetchPsiRaw: fetchPsiRawMock,
}));

vi.mock("@/server/lib/r2", () => ({
  putTextToR2: vi.fn(),
}));

import { fetchLighthouseResult, selectLighthouseSample } from "./lighthouse";

const okPage = (url: string) => ({
  url,
  statusCode: 200,
  fetchClass: "ok" as const,
});

describe("selectLighthouseSample", () => {
  it("does not spend checks on a bot challenge that answered 200", () => {
    const selected = selectLighthouseSample(
      [
        { ...okPage("https://example.com/"), fetchClass: "blocked" },
        okPage("https://example.com/about"),
      ],
      "https://example.com/",
      "auto",
    );

    expect(selected).toEqual(["https://example.com/about"]);
  });

  it("includes a start page reached through a trailing-slash redirect", () => {
    const pages = [
      ...Array.from({ length: 10 }, (_, index) =>
        okPage(`https://example.com/section${index}`),
      ),
      okPage("https://example.com/services/"),
    ];

    const selected = selectLighthouseSample(
      pages,
      "https://example.com/services",
      "auto",
    );

    expect(selected).toHaveLength(10);
    expect(selected[0]).toBe("https://example.com/services/");
  });

  it("prefers an exact start page when both slash forms return 2xx", () => {
    const selected = selectLighthouseSample(
      [
        okPage("https://example.com/services/"),
        okPage("https://example.com/services"),
      ],
      "https://example.com/services",
      "auto",
    );

    expect(selected[0]).toBe("https://example.com/services");
  });

  it("does not sample another page from the start page's template", () => {
    const selected = selectLighthouseSample(
      [
        okPage("https://example.com/products/123"),
        okPage("https://example.com/products/456"),
        okPage("https://example.com/about"),
      ],
      "https://example.com/products/123",
      "auto",
    );

    expect(selected).toEqual([
      "https://example.com/products/123",
      "https://example.com/about",
    ]);
  });
});

describe("fetchLighthouseResult", () => {
  beforeEach(() => {
    getGoogleApiKeyMock.mockResolvedValue("test-key");
  });

  it("runs Lighthouse through PageSpeed Insights, never DataForSEO", async () => {
    fetchPsiRawMock.mockResolvedValue({
      lighthouseResult: {
        finalUrl: "https://example.com/",
        lighthouseVersion: "13.0.0",
        categories: {
          performance: { score: 0.9 },
          accessibility: { score: 0.91 },
          "best-practices": { score: 0.92 },
          seo: { score: 0.93 },
        },
        audits: {
          "largest-contentful-paint": { numericValue: 1000 },
          "cumulative-layout-shift": { numericValue: 0.01 },
        },
      },
    });

    const fetched = await fetchLighthouseResult(
      "https://example.com/",
      "page-1",
      "desktop",
    );

    expect(createDataforseoClientMock).not.toHaveBeenCalled();
    expect(fetched.result).toMatchObject({
      performanceScore: 90,
      seoScore: 93,
      lcpMs: 1000,
    });
    expect(fetched.result.errorMessage).toBeUndefined();
    expect(JSON.parse(fetched.payloadJson ?? "{}")).toMatchObject({
      source: "google-psi",
    });
  });

  it("skips the check without a Google key instead of falling back", async () => {
    getGoogleApiKeyMock.mockResolvedValue(null);

    const fetched = await fetchLighthouseResult(
      "https://example.com/",
      "page-1",
      "mobile",
    );

    expect(fetchPsiRawMock).not.toHaveBeenCalled();
    expect(createDataforseoClientMock).not.toHaveBeenCalled();
    expect(fetched.result.errorMessage).toBe(
      "Google API key not set: Lighthouse check skipped",
    );
  });
});
