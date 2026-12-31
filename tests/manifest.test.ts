import { expect, it } from "vitest";
import manifest from "../goat-app.json";
import { NAMESPACE, TOOLS } from "../src/mcp/schemas.ts";

it("declares the Level 1 runtime, four slots, declarative sidebar and exact permissions", () => {
  expect(manifest).toEqual({
    schemaVersion: 1, id: "goat-novel", slug: "goat_novel", name: "GOAT Novel", description: expect.any(String),
    version: "0.1.0", minGoatVersion: "0.1.5", level: 1,
    runtime: { entry: "dist/index.html", bundleMaxBytes: 2097152, wasm: false },
    ui: {
      slots: ["rail", "right_dock", "tab", "sidebar"], defaultSlot: "tab", icon: "book",
      sidebar: { mode: "declarative", title: "Novel", maxVisibleItems: 5 },
    },
    permissions: { storage: true, composerChip: true, network: false, localAgent: true, bots: false, externalAcp: false },
    mcp: { namespace: "app.goat_novel", tools: TOOLS },
  });
});

it("publishes all nine bare tool names, schemas and read flags", () => {
  expect(manifest.mcp.namespace).toBe(NAMESPACE);
  expect(manifest.mcp.tools).toHaveLength(9);
  expect(Object.fromEntries(manifest.mcp.tools.map(t => [t.name, t.readOnly]))).toEqual({
    list_books: true, read_chapter: true, search_book: true, read_bible: true, upsert_bible_entry: false,
    write_chapter: false, append_scene: false, manage_notes: false, export_manuscript: true,
  });
  for (const tool of manifest.mcp.tools) {
    expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
  }
});
