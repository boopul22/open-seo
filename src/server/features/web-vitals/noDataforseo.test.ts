import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Owner rule: page speed and CrUX data come only from Google's APIs. The
// weekly check (this folder, its workflow and the Web Vitals tab) and the site
// audit's Lighthouse step must never import or call the DataForSEO client.
const ROOTS = [
  "src/server/features/web-vitals",
  "src/server/workflows/WebVitalsWorkflow.ts",
  "src/serverFunctions/webVitals.ts",
  "src/server/mcp/tools/get-web-vitals.ts",
  "src/server/mcp/tools/get-page-speed.ts",
  "src/client/features/web-vitals",
  // The site audit's Lighthouse step runs through PageSpeed Insights too.
  "src/server/lib/audit/lighthouse.ts",
  "src/server/lib/audit/psiLighthouse.ts",
];

function sourceFiles(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
      sourceFiles(join(path, entry.name)),
    );
  } catch {
    return /\.tsx?$/.test(path) && !path.endsWith(".test.ts") ? [path] : [];
  }
}

describe("Web Vitals data sources", () => {
  it("never import or call DataForSEO", () => {
    const files = ROOTS.flatMap(sourceFiles);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      // An import, a client call, or the API host.
      expect(source, file).not.toMatch(
        /(from|import\(|require\()\s*["'][^"'\n]*dataforseo/i,
      );
      expect(source, file).not.toMatch(/dataforseo\w*\.\w+\(/i);
      expect(source, file).not.toMatch(/api\.dataforseo\.com/i);
    }
  });
});
