import {
  checkedRow, PART_PREFIX, conflictCopyKey, conflictError, MAX_TOTAL_BYTES, MAX_VALUE_BYTES, revision, utf8, validateOptions,
  type NovelStorage, type StorageChange, type WriteOptions,
} from "./types.ts";

interface Row { key: string; value: string | null; rev: number }
const STORE = "novel-records";

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
    request.onblocked = () => { blocked = true; reject(new Error("storage_blocked")); };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked || !database.objectStoreNames.contains(STORE)) {
        database.close();
        reject(new Error("invalid_storage_schema"));
      } else resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error("storage_failed"));
  });
}

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error ?? new Error("storage_failed"));
  });
}

function live(row: Row | undefined) {
  if (row === undefined) return null;
  revision(row.rev);
  return row.value === null ? null : checkedRow({ value: row.value, rev: row.rev });
}

export async function indexedDbStorage(name = "goat-novel"): Promise<NovelStorage> {
  if (typeof indexedDB === "undefined" || typeof BroadcastChannel !== "function") throw new Error("storage_unavailable");
  const source = crypto.randomUUID();
  const database = await openDatabase(name);
  let channel: BroadcastChannel;
  try { channel = new BroadcastChannel(`${name}:changes`); }
  catch (error) { database.close(); throw error; }

  let closed = false;
  const writes: number[] = [];
  const listeners = new Set<(event: StorageChange) => void>();
  channel.onmessage = (event: MessageEvent<StorageChange>) => {
    for (const listener of listeners) listener(event.data);
  };
  function assertOpen() {
    if (closed) throw new Error("storage_closed");
  }
  function close() {
    if (closed) return;
    closed = true;
    listeners.clear();
    channel.close();
    database.close();
  }
  database.onversionchange = close;
  database.onclose = close;

  // Both tabs serialize on the same object store. A losing write with keepConflict
  // commits only the attempted value at a new key before rejecting its caller.
  function write(key: string, value: string | null, options?: WriteOptions): Promise<number> {
    return new Promise((resolve, reject) => {
      assertOpen();
      validateOptions(options);
      if (value !== null && utf8.encode(value).length > MAX_VALUE_BYTES) {
        reject(new Error("value_too_large"));
        return;
      }
      const tx = database.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const all = store.getAll();
      let failure: unknown;
      let change: StorageChange | undefined;
      all.onsuccess = () => {
        try {
          const rows = all.result as Row[];
          const row = rows.find(entry => entry.key === key);
          const current = live(row)?.rev ?? 0;
          const stale = options?.expectedRev !== undefined && options.expectedRev !== current;
          if (stale && (value === null || !options?.keepConflict)) throw conflictError();
          if (value === null && !current) return;

          const target = stale ? conflictCopyKey(key) : key;
          const rev = stale ? 1 : revision((row?.rev ?? 0) + 1);
          if (value !== null) {
            let size = utf8.encode(target).length + utf8.encode(value).length;
            for (const other of rows) {
              if (other.key !== target && other.value !== null) {
                size += utf8.encode(other.key).length + utf8.encode(other.value).length;
              }
            }
            if (size > MAX_TOTAL_BYTES) throw new Error("storage_quota_exceeded");
          }
          const now = Date.now();
          while (writes[0] !== undefined && writes[0] <= now - 60_000) writes.shift();
          if (writes.length >= 240) throw new Error("write_rate_exceeded");

          if (stale) {
            store.add({ key: target, value, rev } satisfies Row);
            failure = conflictError(target);
          } else if (value === null && key.startsWith(PART_PREFIX)) {
            // UUID part keys are never reused. Mutable keys retain their revision.
            store.delete(key);
          } else store.put({ key, value, rev } satisfies Row);
          change = { key: target, rev, op: value === null ? "delete" : "set", source };
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.onabort = () => reject(tx.error ?? failure ?? new Error("storage_failed"));
      tx.oncomplete = () => {
        if (change) writes.push(Date.now());
        if (failure) reject(failure);
        else resolve(change?.rev ?? 0);
        if (change && !closed) channel.postMessage(change);
      };
    });
  }
  return {
    kind: "indexeddb", optimistic: true,
    async getWithRev(key) {
      assertOpen();
      return live(await request(database.transaction(STORE).objectStore(STORE).get(key)));
    },
    async set(key, value, options) { return { rev: await write(key, value, options) }; },
    async delete(key, options) { return (await write(key, null, options)) > 0; },
    async keys(prefix = "") {
      assertOpen();
      const rows: Row[] = await request(database.transaction(STORE).objectStore(STORE).getAll());
      return rows.filter(row => row.key.startsWith(prefix) && live(row)).map(row => row.key);
    },
    onChange(listener) {
      assertOpen();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close,
  };
}
