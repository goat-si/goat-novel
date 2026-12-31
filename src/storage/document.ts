import type { Library } from "../core/library.ts";
import { decode, encode } from "./codec.ts";
import { indexedDbStorage } from "./indexeddb.ts";
import { goatStorage } from "./goat.ts";
import { checkedRow, revision, type NovelStorage } from "./types.ts";

export const BOOK_KEY = "goat-novel/book/demo";
const COPY_PREFIX = `conflict/${BOOK_KEY}/`;

export async function selectStorage(): Promise<NovelStorage> {
  if (typeof window === "undefined" || window.goat === undefined) return indexedDbStorage();
  if (!window.goat?.storage) throw new Error("storage_unavailable");
  return goatStorage(window.goat.storage);
}

async function read(storage: NovelStorage, key: string) {
  if (!storage.optimistic) throw new Error("revision_unsupported");
  const row = checkedRow(await storage.getWithRev(key));
  if (!row) return null;
  try {
    return { ...await decode(storage, row.value), rev: row.rev };
  } catch (error) {
    // A simultaneous commit can retire the version whose parts we were reading.
    const current = checkedRow(await storage.getWithRev(key));
    if (!current || current.rev === row.rev) throw error;
    return { ...await decode(storage, current.value), rev: current.rev };
  }
}

export async function loadLibrary(storage: NovelStorage, key = BOOK_KEY): Promise<{ library: Library; rev: number } | null> {
  const saved = await read(storage, key);
  return saved && { library: saved.library, rev: saved.rev };
}

const retired = new WeakMap<NovelStorage, Map<string, number>>();
const writes = new WeakMap<NovelStorage, number[]>();
const lastCost = new WeakMap<NovelStorage, number>();
const WRITES_PER_MINUTE = 240;

/** How far apart saves must be, so that a manuscript of many parts never uses up the host's writes. */
export const saveSpacing = (storage: NovelStorage) => (lastCost.get(storage) ?? 0) * 60_000 / WRITES_PER_MINUTE;

function checkBudget(storage: NovelStorage, cost: number) {
  lastCost.set(storage, cost);
  if (storage.kind === "memory") return;
  const now = Date.now();
  const recent = (writes.get(storage) ?? []).filter(time => time > now - 60_000);
  if (recent.length + cost > WRITES_PER_MINUTE) throw new Error("rate_limited");
  for (let i = 0; i < cost; i++) recent.push(now);
  writes.set(storage, recent);
}

async function retire(storage: NovelStorage, parts: Map<string, number>) {
  for (const [key, expectedRev] of parts) {
    await storage.delete(key, { expectedRev });
    parts.delete(key);
  }
}

export async function saveLibrary(storage: NovelStorage, library: Library, expectedRev: number): Promise<number> {
  revision(expectedRev, 0);
  const next = await encode(library);
  const previous = await read(storage, BOOK_KEY);
  const pending = retired.get(storage);
  // Budget before staging, including the larger of rollback and normal cleanup.
  checkBudget(storage, (pending?.size ?? 0) + next.parts.size + 1 + Math.max(next.parts.size, previous?.parts.size ?? 0));
  if (pending?.size) await retire(storage, pending);
  const staged = new Map<string, number>();
  try {
    for (const [key, value] of next.parts) {
      const result = await storage.set(key, value, { expectedRev: 0 });
      staged.set(key, revision(result.rev));
    }
  } catch (error) {
    await retire(storage, staged);
    throw error;
  }

  // Only the root publishes a complete version. Never sweep by prefix: another
  // tab can be staging parts, and a 409 can already have published a copy.
  let rev: number;
  try {
    const result = await storage.set(BOOK_KEY, next.root, { expectedRev, keepConflict: true });
    rev = revision(result.rev, expectedRev + 1);
  } catch (error) {
    if (staged.size && !(error instanceof Error && "conflictKey" in error && error.conflictKey)) {
      // A lost acknowledgement is ambiguous. Check both kinds of root before rollback.
      const main = await storage.getWithRev(BOOK_KEY);
      let referenced = main?.value === next.root;
      if (!referenced) {
        for (const copy of await listConflictCopies(storage)) {
          if ((await storage.getWithRev(copy))?.value === next.root) { referenced = true; break; }
        }
      }
      if (!referenced) await retire(storage, staged);
    }
    throw error;
  }
  if (previous?.rev === expectedRev && previous.parts.size) {
    // Preserve the committed revision on a cleanup error and retry only
    // the remaining obsolete parts before another write on this connection.
    try { await retire(storage, previous.parts); }
    catch (error) {
      retired.set(storage, previous.parts);
      throw Object.assign(new Error("storage_cleanup_failed", { cause: error }), { committedRev: rev });
    }
  }
  return rev;
}

export async function listConflictCopies(storage: NovelStorage): Promise<string[]> {
  return (await storage.keys(COPY_PREFIX)).filter(key => key.startsWith(COPY_PREFIX)).sort().reverse();
}
