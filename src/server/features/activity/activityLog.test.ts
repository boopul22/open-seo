import { expect, it, vi } from "vitest";
import type { ToolContext } from "@/server/mcp/context";
import { listProjectActivity, recordToolActivity } from "./activityLog";

// Real in-memory SQLite: the log is only useful if what is written reads back.
const { testDb } = await vi.hoisted(async () => {
  const { createClient } = await import("@libsql/client");
  const { drizzle } = await import("drizzle-orm/libsql");
  const memory = createClient({ url: "file::memory:" });
  await memory.execute(
    "CREATE TABLE project_activity_log (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, project_id TEXT NOT NULL, user_id TEXT NOT NULL, actor TEXT NOT NULL, tool TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL)",
  );
  return { testDb: drizzle(memory) };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb }));

function contextFor(organizationId: string): ToolContext {
  return {
    auth: {
      userId: "u1",
      userEmail: "u1@example.com",
      organizationId,
      role: "owner",
      scopes: [],
      clientId: null,
      baseUrl: "https://example.com",
      clientLabel: "Claude Code",
    },
  };
}

const saved = {
  content: [{ type: "text" as const, text: "# Saved 2 keywords\nmore" }],
};

it("logs changes, not reads, and reads them back for the project's org only", async () => {
  await recordToolActivity(
    "save_keywords",
    { projectId: "p1", keywords: ["seo tool", "rank tracker"] },
    saved,
    contextFor("org1"),
  );
  await recordToolActivity(
    "get_domain_overview",
    { projectId: "p1", domain: "example.com" },
    saved,
    contextFor("org1"),
  );

  expect(
    await listProjectActivity({ projectId: "p1", organizationId: "org1" }, 10),
  ).toEqual([
    expect.objectContaining({
      actor: "Claude Code",
      tool: "save_keywords",
      summary: 'Saved 2 keywords — keywords=["seo tool", "rank tracker"]',
    }),
  ]);
  expect(
    await listProjectActivity({ projectId: "p1", organizationId: "org2" }, 10),
  ).toEqual([]);
});
