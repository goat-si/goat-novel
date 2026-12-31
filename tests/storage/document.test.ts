import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
import { createSeedLibrary } from "../../src/core/library.ts";
import { BOOK_KEY, listConflictCopies, loadLibrary, saveLibrary, selectStorage } from "../../src/storage/document.ts";
import { goatStorage } from "../../src/storage/goat.ts";
import { MAX_TOTAL_BYTES, MAX_VALUE_BYTES, type StoredValue, type WriteOptions } from "../../src/storage/types.ts";

afterEach(() => { vi.unstubAllGlobals(); });

function library(title: string, text?: string) {
  const data = createSeedLibrary();
  data.books[0]!.title = title;
  if (text) data.books[0]!.chapters[0]!.paragraphs.push(text);
  return data;
}

function host(conflict: "hint" | "unreported" | "none" = "unreported") {
  const rows = new Map<string, StoredValue>();
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const usage = () => [...rows].reduce((n, [k, v]) => n + bytes(k) + bytes(v.value), 0);
  const bridge = {
    get: async (key: string) => rows.get(key)?.value ?? null,
    getWithRev: async (key: string) => rows.get(key) ?? null,
    keys: async () => [...rows.keys()],
    set: vi.fn(async (key: string, value: string, options?: WriteOptions) => {
      if (bytes(value) > MAX_VALUE_BYTES) throw new Error("value_too_large");
      const prev = rows.get(key);
      const rev = prev?.rev ?? 0;
      if (options?.expectedRev !== rev) {
        if (conflict === "none" || !options?.keepConflict) throw new Error("conflict");
        const conflictKey = `conflict/${key}/123`;
        rows.set(conflictKey, { value, rev: 1 });
        if (conflict === "hint") throw { status: 409, conflictKey };
        throw { status: 409 };
      }
      if (usage() + bytes(value) + (prev ? -bytes(prev.value) : bytes(key)) > MAX_TOTAL_BYTES) throw new Error("quota_exceeded");
      rows.set(key, { value, rev: rev + 1 });
      return { rev: rev + 1 };
    }),
    delete: vi.fn(async (key: string, opts?: WriteOptions) => {
      if (rows.get(key)?.rev !== opts?.expectedRev) throw new Error("conflict");
      return rows.delete(key);
    }),
    onChange: () => () => {},
  };
  return { storage: goatStorage(bridge), rows, bridge, usage };
}

it("selects only durable adapters, refuses a damaged embedded bridge", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("window", { goat: { storage: host().bridge } });
  expect((await selectStorage()).kind).toBe("goat");
  vi.stubGlobal("window", { goat: {} });
  await expect(selectStorage()).rejects.toThrow("storage_unavailable");
  vi.stubGlobal("window", {});
  const standalone = await selectStorage();
  expect(standalone.kind).toBe("indexeddb");
  expect(await loadLibrary(standalone)).toBeNull();
  const data = library("one", "번역🌊".repeat(90000));
  expect(await saveLibrary(standalone, data, 0)).toBe(1);
  const attempted = library("two");
  await expect(saveLibrary(standalone, attempted, 0)).rejects.toThrow("conflict");
  standalone.close();
  const reopened = await selectStorage();
  try {
    expect(await loadLibrary(reopened)).toEqual({ library: data, rev: 1 });
    const [copy] = await listConflictCopies(reopened);
    expect((await loadLibrary(reopened, copy))?.library).toEqual(attempted);
  } finally { reopened.close(); }
});

it.each(["hint", "unreported", "none"] as const)("recovers exactly the attempted draft when the host returns %s", async mode => {
  const { storage, bridge, rows } = host(mode);
  const won = library("winner");
  const lost = library("draft");
  expect(await saveLibrary(storage, won, 0)).toBe(1);
  expect(bridge.set).toHaveBeenCalledWith(BOOK_KEY, JSON.stringify(won), { expectedRev: 0, keepConflict: true });
  rows.set(`conflict/${BOOK_KEY}/000`, { value: JSON.stringify(won), rev: 1 });
  const error = await saveLibrary(storage, lost, 0).catch(e => e);
  const copies = await listConflictCopies(storage);
  expect(copies).toHaveLength(2);
  expect(error).toMatchObject({ message: "conflict", conflictKey: copies[0] });
  if (mode !== "none") expect(error.conflictKey).toBe(`conflict/${BOOK_KEY}/123`);
  expect(await loadLibrary(storage)).toEqual({ library: won, rev: 1 });
  const draft = await loadLibrary(storage, error.conflictKey);
  expect(draft?.library).toEqual(lost);
  expect(await saveLibrary(storage, draft!.library, 1)).toBe(2);
  expect(await loadLibrary(storage)).toEqual({ library: lost, rev: 2 });
});

// Incompressible enough to exercise the part protocol even with compression enabled.
function manuscript() {
  let n = 733;
  return Array.from({ length: 280_000 }, () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return String.fromCharCode(0xac00 + (n >>> 19));
  }).join("") + "🌊";
}

it("bounds live bytes and writes across edits and leaves multipart conflict copies independently restorable", async () => {
  const { storage, rows, usage, bridge } = host();
  const text = manuscript();
  for (let rev = 0; rev < 16; rev++) {
    const next = library("large" + rev, text + rev);
    expect(await saveLibrary(storage, next, rev)).toBe(rev + 1);
    expect(await loadLibrary(storage)).toEqual({ library: next, rev: rev + 1 });
    expect(usage()).toBeLessThan(2 * 1024 * 1024);
    expect(rows.size).toBeGreaterThan(1);
  }
  expect(bridge.set.mock.calls.length + bridge.delete.mock.calls.length).toBeLessThan(240);
  const stale = library("stale", text);
  const error = await saveLibrary(storage, stale, 1).catch(e => e);
  expect(error).toMatchObject({ message: "conflict", conflictKey: expect.stringMatching(/^conflict\//) });
  expect((await loadLibrary(storage))?.rev).toBe(16);
  await saveLibrary(storage, library("small"), 16);
  expect((await loadLibrary(storage, error.conflictKey))?.library).toEqual(stale);
  await saveLibrary(storage, stale, 17);
  expect((await loadLibrary(storage))?.library).toEqual(stale);
});

it("does not publish incomplete parts and rejects damaged or missing data", async () => {
  const { storage, bridge, rows } = host();
  const data = library("large", manuscript());
  const original = library("safe");
  await saveLibrary(storage, original, 0);
  const write = bridge.set.getMockImplementation()!;
  bridge.set.mockImplementationOnce(write).mockRejectedValueOnce(new Error("quota_exceeded"));
  await expect(saveLibrary(storage, data, 1)).rejects.toThrow("quota_exceeded");
  expect([...rows.keys()]).toEqual([BOOK_KEY]);
  expect((await loadLibrary(storage))?.library).toEqual(original);
  await saveLibrary(storage, data, 1);
  const part = [...rows.keys()].find(k => k !== BOOK_KEY)!;
  rows.set(part, { value: "damaged", rev: 1 });
  await expect(loadLibrary(storage)).rejects.toThrow();
  rows.delete(part);
  await expect(loadLibrary(storage)).rejects.toThrow();
  rows.set(BOOK_KEY, { value: "{}", rev: 1 });
  await expect(loadLibrary(storage)).rejects.toThrow("invalid_library");
  rows.set(BOOK_KEY, { value: "{", rev: 1 });
  await expect(loadLibrary(storage)).rejects.toThrow();
  await expect(saveLibrary(storage, data, 1)).rejects.toThrow();
  expect(rows.get(BOOK_KEY)?.value).toBe("{");
});

it("does not roll back a committed multipart root on a lost acknowledgement", async () => {
  const { storage, bridge } = host();
  const data = library("durable", manuscript());
  const write = bridge.set.getMockImplementation()!;
  bridge.set.mockImplementation(async (key, value, opts) => {
    const result = await write(key, value, opts);
    if (key === BOOK_KEY) throw new Error("lost_ack");
    return result;
  });
  await expect(saveLibrary(storage, data, 0)).rejects.toThrow("lost_ack");
  expect(await loadLibrary(storage)).toEqual({ library: data, rev: 1 });
});

it("retains the successful revision and retries failed cleanup before the next commit", async () => {
  const { storage, bridge, rows } = host();
  await saveLibrary(storage, library("large", manuscript()), 0);
  bridge.delete.mockRejectedValueOnce(new Error("busy"));
  const next = library("small");
  await expect(saveLibrary(storage, next, 1)).rejects.toMatchObject({
    message: "storage_cleanup_failed", committedRev: 2, cause: { message: "busy" },
  });
  expect(await loadLibrary(storage)).toEqual({ library: next, rev: 2 });
  expect(await saveLibrary(storage, library("next"), 2)).toBe(3);
  expect([...rows.keys()]).toEqual([BOOK_KEY]);
});

it("refuses writes beyond the minute budget before issuing a partial write", async () => {
  const { storage, bridge } = host();
  const clock = vi.spyOn(Date, "now").mockReturnValue(10);
  try {
    const data = library("title");
    for (let i = 0; i < 240; i++) await saveLibrary(storage, data, i);
    await expect(saveLibrary(storage, data, 240)).rejects.toThrow("rate_limited");
    expect(bridge.set).toHaveBeenCalledTimes(240);
    clock.mockReturnValue(60_011);
    expect(await saveLibrary(storage, data, 240)).toBe(241);
  } finally { clock.mockRestore(); }
});
