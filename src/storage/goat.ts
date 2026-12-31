import {
  checkedRow, conflictCopyKey, conflictError, isConflict, MAX_VALUE_BYTES, revision, utf8, validateOptions,
  type NovelStorage, type StorageChange, type StoredValue, type WriteOptions,
} from "./types.ts";

interface GoatStorageBridge {
  get?(key: string): Promise<string | null>;
  getWithRev?(key: string): Promise<StoredValue | null>;
  set(key: string, value: string, options?: WriteOptions): Promise<{ rev: number } | null | undefined>;
  delete(key: string, options?: WriteOptions): Promise<boolean>;
  keys(prefix?: string): Promise<string[]>;
  onChange?(callback: (event: StorageChange) => void): () => void;
}

export function goatStorage(bridge: GoatStorageBridge): NovelStorage {
  if (typeof bridge?.getWithRev !== "function") throw new Error("revision_unsupported");
  if ([bridge.set, bridge.delete, bridge.keys, bridge.onChange].some(fn => typeof fn !== "function")) {
    throw new Error("storage_unavailable");
  }
  const subscriptions = new Set<() => void>();
  let closed = false;
  function assertOpen() {
    if (closed) throw new Error("storage_closed");
  }

  async function getWithRev(key: string) {
    assertOpen();
    return checkedRow(await bridge.getWithRev!(key));
  }

  async function keys(prefix = "") {
    assertOpen();
    const names = await bridge.keys(prefix);
    if (!Array.isArray(names) || names.some(key => typeof key !== "string")) throw new Error("invalid_storage_keys");
    return names.filter(key => key.startsWith(prefix)).sort();
  }

  // Some shells forward only the 409, even when the host has already written a copy.
  async function preserve(key: string, value: string, error: unknown): Promise<string> {
    const prefix = `conflict/${key}/`;
    const hint = (error as { conflictKey?: unknown }).conflictKey;
    if (typeof hint === "string" && hint.startsWith(prefix) && (await getWithRev(hint))?.value === value) return hint;
    for (const copy of (await keys(prefix)).reverse()) {
      if ((await getWithRev(copy))?.value === value) return copy;
    }
    const copy = conflictCopyKey(key);
    try {
      await set(copy, value, { expectedRev: 0, keepConflict: false });
    } catch (cause) {
      throw new Error("conflict_copy_failed", { cause });
    }
    return copy;
  }

  async function set(key: string, value: string, options?: WriteOptions) {
    assertOpen();
    validateOptions(options);
    if (utf8.encode(value).length > MAX_VALUE_BYTES) throw new Error("value_too_large");
    try {
      const result = await bridge.set(key, value, options);
      return { rev: revision(result?.rev, (options?.expectedRev ?? 0) + 1) };
    } catch (error) {
      if (!isConflict(error)) throw error;
      throw conflictError(options?.keepConflict ? await preserve(key, value, error) : undefined);
    }
  }

  return {
    kind: "goat", optimistic: true, getWithRev, set, keys,
    async delete(key, options) {
      assertOpen();
      validateOptions(options);
      try {
        const deleted = await bridge.delete(key, options);
        if (typeof deleted !== "boolean") throw new Error("invalid_storage_result");
        return deleted;
      } catch (error) {
        if (isConflict(error)) throw conflictError();
        throw error;
      }
    },
    onChange(listener) {
      assertOpen();
      const unsubscribe = bridge.onChange!(listener);
      if (typeof unsubscribe !== "function") throw new Error("invalid_subscription");
      const stop = () => { if (subscriptions.delete(stop)) unsubscribe(); };
      subscriptions.add(stop);
      return stop;
    },
    close() {
      closed = true;
      for (const stop of subscriptions) stop();
    },
  };
}
