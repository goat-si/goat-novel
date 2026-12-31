import { randomUUID } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync, existsSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it, onTestFinished } from "vitest";
import { activeBook, createSeedLibrary, parseLibrary } from "../../src/core/library.ts";
import { openBridge } from "../../src/mcp/bridge.ts";
import { NAMESPACE, TOOLS } from "../../src/mcp/schemas.ts";
import { documentHost } from "../../mcp-server/document.ts";

type Args = Record<string, unknown>;
type Call = (name: string, args?: Args) => Promise<unknown>;

function browserBridge() {
  const handlers = new Map<string, (args: unknown) => unknown>();
  const host = { goat: { tools: {
    handle(name: string, handler: (args: unknown) => unknown) {
      expect(handlers.has(name)).toBe(false);
      handlers.set(name, handler);
      return () => { expect(handlers.delete(name)).toBe(true); };
    },
  } } } as Window;
  const close = openBridge(host, documentHost());
  onTestFinished(close);
  return { host, handlers, close };
}

async function connect(doc?: string) {
  const client = new Client({ name: "novel-contract-tests", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["mcp-server/index.ts", ...(doc ? ["--doc", doc] : [])],
  });
  onTestFinished(async () => { await client.close(); });
  await client.connect(transport);
  expect(client.getServerVersion()).toMatchObject({ name: "goat-novel", version: "0.1.0" });
  const call: Call = async (name, args = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const content = response.content as { type: string; text: string }[];
    expect(content).toEqual([{ type: "text", text: expect.any(String) }]);
    const payload = JSON.parse(content[0]!.text);
    if (response.isError) throw Object.assign(new Error(payload.message), { code: payload.error });
    expect(response.structuredContent).toEqual(payload);
    return payload;
  };
  return { call, client };
}

async function exercise(call: Call) {
  const called = new Set<string>();
  const run: Call = (name, args) => {
    called.add(name);
    return call(name, args);
  };
  const { activeId, rev } = await run("list_books") as { activeId: string; rev: number };
  expect(activeId).toBe("demo-novel");
  expect(rev).toBe(1);
  const chapter = { bookId: activeId, chapterIndex: 0 };
  await expect(run("read_chapter", chapter)).resolves.toMatchObject({
    rev, spoilerSafe: true, paragraphs: expect.any(Array), text: expect.stringContaining("비가 그친 뒤"),
  });
  await expect(run("read_chapter", { chapterIndex: 2 })).rejects.toMatchObject({ code: "spoiler_blocked" });
  await expect(run("search_book", { query: "봉투" })).resolves.toMatchObject({ matches: [], rev, spoilerSafe: true });
  await expect(run("search_book", { query: "봉투", spoilerSafe: false, limit: 1 })).resolves.toMatchObject({
    matches: [{ chapterIndex: 2, excerpt: expect.stringContaining("봉투") }], rev,
  });
  await expect(run("list_books", { unexpected: true })).rejects.toMatchObject({ code: "invalid_args" });
  await expect(run("write_chapter", { ...chapter, text: "무효" })).rejects.toMatchObject({ code: "invalid_args" });
  await expect(run("write_chapter", { ...chapter, text: "첫 줄", expectedRev: rev })).resolves.toMatchObject({
    rev: rev + 1, agentChapterIndex: 0, agentEditAt: expect.any(Number),
  });
  const append = { ...chapter, text: "둘째 줄" };
  const entry = { id: "bird", name: "새", description: "창문 옆" };
  const add = { action: "add", note: { chapterIndex: 0, paragraphIndex: 0, quote: "첫 줄", body: "기억" } };
  const upsert = { section: "items", entry };
  for (const [name, args] of [
    ["write_chapter", { ...chapter, text: "잃은 글" }], ["append_scene", append],
    ["manage_notes", add], ["upsert_bible_entry", upsert],
  ] as const) {
    await expect(run(name, { ...args, expectedRev: rev })).rejects.toMatchObject({ code: "conflict" });
  }
  const appended = await run("append_scene", append) as { scene: object };
  expect(appended).toMatchObject({ scene: { stage: "쓰기", title: expect.any(String) }, rev: rev + 2, agentChapterIndex: 0 });
  expect(appended.scene).not.toHaveProperty("text");
  await expect(run("read_chapter", { ...chapter, spoilerSafe: false })).resolves.toMatchObject({
    paragraphs: ["첫 줄", "둘째 줄"], text: "첫 줄\n\n둘째 줄", rev: rev + 2,
  });
  await expect(run("upsert_bible_entry", { ...upsert, expectedRev: rev + 2 })).resolves.toMatchObject({ entry, rev: rev + 3 });
  await expect(run("read_bible", { section: "items" })).resolves.toMatchObject({ section: expect.arrayContaining([entry]), rev: rev + 3 });
  await expect(run("manage_notes", { ...add, expectedRev: rev + 3 })).rejects.toMatchObject({code:"spoiler_blocked"});
  await expect(run("manage_notes", { ...add, spoilerSafe:false, expectedRev: rev + 3 })).resolves.toMatchObject({ rev: rev + 4 });
  await expect(run("manage_notes", { action: "list" })).resolves.toMatchObject({notes:[]});
  await expect(run("manage_notes", { action: "list", spoilerSafe:false })).resolves.toMatchObject({
    rev: rev + 4, notes: expect.arrayContaining([expect.objectContaining(add.note)]),
  });
  await expect(run("export_manuscript", { format: "md" })).resolves.toMatchObject({
    rev: rev + 4, format: "md", content: expect.stringContaining("첫 줄\n\n둘째 줄"),
  });
  expect([...called].sort()).toEqual(TOOLS.map(t => t.name).sort());
}

it.each(["relay", "window", "namespaced window"])("registers and executes all nine tools via %s, then removes handlers", async door => {
  const { host, handlers, close } = browserBridge();
  const app = host.__GOAT_APP_MCP__!;
  expect(app.namespace).toBe(NAMESPACE);
  expect(app.tools).toEqual(TOOLS);
  expect([...handlers.keys()]).toEqual(TOOLS.map(t => t.name));
  const relay = handlers.get("list_books")!;
  await exercise(door === "relay" ? async (name, args) => handlers.get(name)!(args) :
    (name, args) => app.call(door === "window" ? name : NAMESPACE + "." + name, args));
  await expect(app.call("app.other.list_books")).rejects.toMatchObject({ code: "unknown_tool" });
  close();
  close();
  expect(handlers.size).toBe(0);
  expect(host.__GOAT_APP_MCP__).toBeUndefined();
  await expect(app.call("list_books")).rejects.toMatchObject({ code: "bridge_closed" });
  await expect(relay({})).rejects.toMatchObject({ code: "bridge_closed" });
});

it("rolls back a partially registered relay", () => {
  const registered = new Set<string>();
  const host = { goat: { tools: { handle(name: string, _handler: (args: unknown) => unknown) {
    if (registered.size === 3) throw new Error("relay unavailable");
    registered.add(name);
    return () => { registered.delete(name); };
  } } } } as Window;
  expect(() => openBridge(host, documentHost())).toThrow("relay unavailable");
  expect(registered.size).toBe(0);
  expect(host.__GOAT_APP_MCP__).toBeUndefined();
});

it("initializes, lists and exercises all nine tools over SDK stdio", async () => {
  const { call, client } = await connect();
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(9);
  for (const [i, tool] of TOOLS.entries()) {
    expect(tools[i]).toMatchObject({
      name: tool.name, inputSchema: tool.inputSchema, description: tool.description, annotations: { readOnlyHint: tool.readOnly },
    });
    expect(tools[i]?.inputSchema).toEqual(tool.inputSchema);
  }
  await exercise(call);
  await expect(call("not_a_tool")).rejects.toMatchObject({ code: "unknown_tool" });
});

function documentPath() {
  const path = "tests/mcp/" + randomUUID() + ".json";
  onTestFinished(() => {
    for (const file of [path, path + ".lock"]) if (existsSync(file)) unlinkSync(file);
  });
  return path;
}

it("serializes two SDK processes writing the same revision and refreshes the loser", async () => {
  const doc = documentPath();
  writeFileSync(doc, JSON.stringify({ ...createSeedLibrary(), revision: 0 }));
  const [a, b] = await Promise.all([connect(doc), connect(doc)]);
  const pair = [a, b];
  for (const peer of pair) await expect(peer.call("list_books")).resolves.toMatchObject({ rev: 0 });
  const results = await Promise.allSettled(pair.map((peer, i) =>
    peer.call("write_chapter", { chapterIndex: 0, text: "winner-" + i, expectedRev: 0 })));
  const winner = results.findIndex(result => result.status === "fulfilled");
  expect(winner).toBeGreaterThanOrEqual(0);
  expect(results[1 - winner]).toMatchObject({ status: "rejected", reason: { code: "conflict" } });
  const loser = pair[1 - winner]!;
  await expect(loser.call("read_chapter", { chapterIndex: 0, spoilerSafe: false })).resolves.toMatchObject({ rev: 1, text: "winner-" + winner });
  await expect(loser.call("append_scene", { chapterIndex: 0, text: "again" })).resolves.toMatchObject({ rev: 2 });
  const saved = parseLibrary(JSON.parse(readFileSync(doc, "utf8")));
  expect(saved.revision).toBe(2);
  expect(activeBook(saved).chapters[0]!.paragraphs).toEqual(["winner-" + winner, "again"]);
  expect(existsSync(doc + ".lock")).toBe(false);
});

it("leaves busy or malformed files untouched and recovers after contention", async () => {
  const doc = documentPath();
  const { call } = await connect(doc);
  writeFileSync(doc + ".lock", "held");
  const append = { chapterIndex: 1, text: "시작" };
  await expect(call("append_scene", append)).rejects.toMatchObject({ code: "conflict" });
  expect(readFileSync(doc + ".lock", "utf8")).toBe("held");
  expect(existsSync(doc)).toBe(false);
  unlinkSync(doc + ".lock");
  await expect(call("append_scene", append)).resolves.toMatchObject({ rev: 2 });
  const reopened = await connect(doc);
  await expect(reopened.call("read_chapter", { chapterIndex: 1, spoilerSafe: false })).resolves.toMatchObject({
    rev: 2, text: expect.stringContaining("시작"),
  });
  writeFileSync(doc, "{invalid");
  await expect(call("append_scene", append)).rejects.toMatchObject({ code: "invalid_library" });
  expect(readFileSync(doc, "utf8")).toBe("{invalid");
});

it("keeps a replacement bridge live when an older instance closes", async () => {
  const host = {} as Window;
  const first = openBridge(host, documentHost());
  const stale = host.__GOAT_APP_MCP__!;
  const second = openBridge(host, documentHost());
  try {
    await expect(stale.call("list_books")).rejects.toMatchObject({ code: "bridge_closed" });
    first();
    await expect(host.__GOAT_APP_MCP__!.call("list_books")).resolves.toMatchObject({ rev: 1 });
  } finally {
    first();
    second();
  }
  expect(host.__GOAT_APP_MCP__).toBeUndefined();
});
