import {
  conflictCopyKey, conflictError, MAX_TOTAL_BYTES, MAX_VALUE_BYTES, type NovelStorage, type StorageChange, type WriteOptions,
} from "./types.ts";

interface Row { value: string | null; rev: number }
export interface MemoryCells { readonly rows: Map<string, Row>; readonly listeners: Set<(event: StorageChange) => void> }

export function createMemoryCells(): MemoryCells { return { rows: new Map(), listeners: new Set() }; }

/** Test double only. Production selection never imports this module. */
export function memoryStorage(cells = createMemoryCells(), source = `memory-${Math.random().toString(36).slice(2)}`): NovelStorage {
  const writes: number[] = [];
  const owned = new Set<(event: StorageChange) => void>();
  let closed = false;
  const assertOpen = () => { if (closed) throw new Error("storage_closed"); };
  const bytes = (value: string | null) => value === null ? 0 : new TextEncoder().encode(value).byteLength;
  const totalBytes = () => [...cells.rows.values()].reduce((sum, row) => sum + bytes(row.value), 0);
  const emit = (key: string, rev: number, op: "set" | "delete") => {
    const event = { key, rev, op, source } satisfies StorageChange;
    for (const listener of cells.listeners) listener(event);
  };
  const write = (key: string, value: string | null, options?: WriteOptions): number => {
    assertOpen();
    if (value !== null && bytes(value) > MAX_VALUE_BYTES) throw new Error("value_too_large");
    const row = cells.rows.get(key);
    const current = row?.value == null ? 0 : row.rev;
    if (options?.expectedRev !== undefined && options.expectedRev !== current) throw conflictError();
    if (value !== null && totalBytes() - bytes(row?.value ?? null) + bytes(value) > MAX_TOTAL_BYTES) throw new Error("storage_quota_exceeded");
    const now = Date.now();
    while (writes[0] !== undefined && writes[0] <= now - 60_000) writes.shift();
    if (writes.length >= 240) throw new Error("write_rate_exceeded");
    writes.push(now);
    const rev = (row?.rev ?? 0) + 1;
    cells.rows.set(key, { value, rev });
    emit(key, rev, value === null ? "delete" : "set");
    return rev;
  };
  const set = async (key: string, value: string, options?: WriteOptions) => {
    try { return { rev: write(key, value, options) }; }
    catch (error) {
      if (!(options?.keepConflict && error instanceof Error && error.message === "conflict")) throw error;
      const keyOfCopy = conflictCopyKey(key);
      write(keyOfCopy, value, { expectedRev: 0 });
      throw conflictError(keyOfCopy);
    }
  };
  return {
    kind: "memory", optimistic: true,
    async getWithRev(key) { assertOpen(); const row = cells.rows.get(key); return row?.value === null || row === undefined ? null : { value: row.value, rev: row.rev }; },
    set,
    async delete(key, options) {
      assertOpen();
      const row = cells.rows.get(key);
      if (options?.expectedRev !== undefined && options.expectedRev !== (row?.value == null ? 0 : row.rev)) throw conflictError();
      if (!row || row.value === null) return false;
      write(key, null, options);
      return true;
    },
    async keys(prefix = "") { assertOpen(); return [...cells.rows].filter(([key, row]) => key.startsWith(prefix) && row.value !== null).map(([key]) => key).sort(); },
    onChange(listener) {
      assertOpen();
      owned.add(listener);
      cells.listeners.add(listener);
      return () => { owned.delete(listener); cells.listeners.delete(listener); };
    },
    close() {
      closed = true;
      for (const listener of owned) cells.listeners.delete(listener);
      owned.clear();
    },
  };
}
