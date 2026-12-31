import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { indexedDbStorage } from "../../src/storage/indexeddb.ts";
import { goatStorage } from "../../src/storage/goat.ts";
import type { NovelStorage, StorageChange } from "../../src/storage/types.ts";

const connections: NovelStorage[] = [];
beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  vi.unstubAllGlobals();
});

async function open() {
  const storage = await indexedDbStorage();
  connections.push(storage);
  return storage;
}

it("rejects missing persistence, live channel or revision support", async () => {
  vi.stubGlobal("indexedDB", undefined);
  await expect(indexedDbStorage()).rejects.toThrow("storage_unavailable");
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("BroadcastChannel", undefined);
  await expect(indexedDbStorage()).rejects.toThrow("storage_unavailable");
  expect(() => goatStorage({ ...bridge(), getWithRev: undefined })).toThrow("revision_unsupported");
  expect(() => goatStorage({ ...bridge(), onChange: undefined })).toThrow("storage_unavailable");
});

it("commits exactly one concurrent create and stores the other as a conflict in the same database", async () => {
  const a = await open();
  const b = await open();
  const results = await Promise.allSettled([a, b].map((s, i) =>
    s.set("x", String(i), { expectedRev: 0, keepConflict: true })));
  expect(results.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  const loser = results.findIndex(r => r.status === "rejected");
  const [copy] = await b.keys("conflict/x/");
  expect(copy).toMatch(/^conflict\/x\/.+/);
  expect(results[loser]).toMatchObject({ reason: { message: "conflict", conflictKey: copy } });
  expect(await a.getWithRev(copy!)).toEqual({ value: String(loser), rev: 1 });
  expect(await b.getWithRev("x")).toEqual({ value: String(1 - loser), rev: 1 });
  await expect(a.delete("x", { expectedRev: 0 })).rejects.toThrow("conflict");
  expect(await a.delete("x", { expectedRev: 1 })).toBe(true);
  await expect(b.delete("x", { expectedRev: 1 })).rejects.toThrow("conflict");
  expect(await b.delete("x", { expectedRev: 0 })).toBe(false);
  expect((await b.set("x", "new", { expectedRev: 0 })).rev).toBeGreaterThan(1);
});

it("notifies peers only after commit and unregisters listeners", async () => {
  const a = await open();
  const b = await open();
  const seen = vi.fn();
  const off = b.onChange(seen);
  const next = () => new Promise<StorageChange>(resolve => {
    const done = b.onChange(event => { done(); resolve(event); });
  });
  const first = next();
  await a.set("x", "ok", { expectedRev: 0 });
  expect(await first).toMatchObject({ key: "x", rev: 1, op: "set" });
  expect(await b.getWithRev("x")).toEqual({ value: "ok", rev: 1 });
  off();
  const last = next();
  await a.delete("x", { expectedRev: 1 });
  expect(await last).toMatchObject({ key: "x", op: "delete" });
  expect(seen).toHaveBeenCalledTimes(1);
  b.close();
  await expect(b.getWithRev("x")).rejects.toThrow("storage_closed");
});

function bridge() {
  return {
    get: async () => null, getWithRev: async () => null,
    keys: async () => [], delete: async () => false, set: async () => ({ rev: 1 }),
    onChange: () => () => {},
  };
}

it("refuses missing, invalid and non-advancing revisions and propagates non-conflict failures", async () => {
  const storage = goatStorage({ ...bridge(), getWithRev: async () => ({ value: "data", rev: 0 }),
    set: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ rev: 1 }).mockRejectedValueOnce(new Error("quota_exceeded")) });
  await expect(storage.getWithRev("x")).rejects.toThrow("invalid_revision");
  await expect(storage.set("x", "a", { expectedRev: 0 })).rejects.toThrow("invalid_revision");
  await expect(storage.set("x", "b", { expectedRev: 1 })).rejects.toThrow("invalid_revision");
  await expect(storage.set("x", "c", { expectedRev: 1, keepConflict: true })).rejects.toThrow("quota_exceeded");
  await expect(storage.set("x", "d", { expectedRev: NaN })).rejects.toThrow("invalid_revision");
});

it("forwards GOAT changes and disposes subscriptions exactly once", async () => {
  const listeners = new Set<(event: StorageChange) => void>();
  const storage = goatStorage({ ...bridge(), onChange(callback) {
    listeners.add(callback);
    return () => { listeners.delete(callback); };
  } });
  const seen = vi.fn();
  const off = storage.onChange(seen);
  const event = { key: "x", rev: 3, op: "set", source: "other" } as const;
  for (const listener of listeners) listener(event);
  expect(seen).toHaveBeenCalledWith(event);
  off();
  expect(listeners.size).toBe(0);
  storage.onChange(seen);
  storage.close();
  expect(listeners.size).toBe(0);
  await expect(storage.set("x", "y")).rejects.toThrow("storage_closed");
});

it("keeps test-only memory observers independent", async () => {
  const { memoryStorage, createMemoryCells } = await import("../../src/storage/memory.ts");
  const cells = createMemoryCells();
  const left = memoryStorage(cells);
  const right = memoryStorage(cells);
  const seen = vi.fn();
  right.onChange(seen);
  left.close();
  await right.set("key", "value", { expectedRev: 0 });
  expect(seen).toHaveBeenCalledOnce();
  await expect(right.set("key", "other", { expectedRev: 0, keepConflict: true })).rejects.toMatchObject({
    message: "conflict", conflictKey: expect.stringMatching(/^conflict\/key\//),
  });
  right.close();
});

it("bounds IndexedDB values, app bytes including conflict copies, and concurrent writes", async () => {
  const db = await open();
  const large = "x".repeat(256 * 1024);
  await expect(db.set("x", large + "가")).rejects.toThrow("value_too_large");
  for (let i = 0; i < 39; i++) await db.set(String(i), large, { expectedRev: 0 });
  await expect(db.set("0", large, { expectedRev: 0, keepConflict: true })).rejects.toThrow("storage_quota_exceeded");
  expect(await db.keys("conflict/")).toEqual([]);
  expect((await db.getWithRev("0"))?.rev).toBe(1);
  const other = await indexedDbStorage("limited");
  connections.push(other);
  const edits = await Promise.allSettled(Array.from({ length: 241 }, () => other.set("x", "y")));
  expect(edits.filter(r => r.status === "fulfilled")).toHaveLength(240);
  expect(edits[240]).toMatchObject({ reason: { message: "write_rate_exceeded" } });
});
