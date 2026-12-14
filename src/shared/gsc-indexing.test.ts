import { describe, expect, it } from "vitest";
import { indexingStatus, reasonSource, urlInProperty } from "./gsc-indexing";

const inspected = { inspectedAt: "2026-12-14T00:00:00Z", inspectError: null };

describe("urlInProperty", () => {
  it("holds every subdomain and scheme for a domain property", () => {
    expect(
      urlInProperty("sc-domain:example.com", "http://blog.example.com/a"),
    ).toBe(true);
    expect(
      urlInProperty("sc-domain:example.com", "https://notexample.com/"),
    ).toBe(false);
  });

  it("holds only URLs under a URL-prefix property", () => {
    expect(urlInProperty("https://example.com/", "https://example.com/a")).toBe(
      true,
    );
    expect(
      urlInProperty("https://example.com/", "https://www.example.com/a"),
    ).toBe(false);
  });
});

describe("indexingStatus", () => {
  it("reads the report's curly-quoted noindex reason as not indexed", () => {
    const state = "Excluded by ‘noindex’ tag";
    expect(
      indexingStatus({
        coverageState: state,
        verdict: "NEUTRAL",
        ...inspected,
      }),
    ).toBe("not_indexed");
    expect(reasonSource(state)).toBe("Website");
  });

  it("falls back on the verdict for a reason it doesn't know", () => {
    expect(
      indexingStatus({
        coverageState: "Some new state",
        verdict: "PASS",
        ...inspected,
      }),
    ).toBe("indexed");
  });

  it("tells a failed check from one not made yet", () => {
    expect(
      indexingStatus({
        coverageState: null,
        verdict: null,
        inspectedAt: "2026-12-14",
        inspectError: "timeout",
      }),
    ).toBe("error");
    expect(
      indexingStatus({
        coverageState: null,
        verdict: null,
        inspectedAt: null,
        inspectError: null,
      }),
    ).toBe("unchecked");
  });
});
