export interface StorageChange {
  readonly key: string;
  readonly rev: number;
  readonly op: "set" | "delete";
  readonly source: string;
}

export interface StoredValue { readonly value: string; readonly rev: number }
export interface WriteOptions { readonly expectedRev?: number; readonly keepConflict?: boolean }

export interface NovelStorage {
  readonly kind: "goat" | "indexeddb" | "memory";
  readonly optimistic: boolean;
  getWithRev(key: string): Promise<StoredValue | null>;
  set(key: string, value: string, options?: WriteOptions): Promise<{ readonly rev: number; readonly conflictKey?: string }>;
  delete(key: string, options?: WriteOptions): Promise<boolean>;
  keys(prefix?: string): Promise<string[]>;
  onChange(callback: (event: StorageChange) => void): () => void;
  close(): void;
}

export function conflictError(conflictKey?: string) {
  return Object.assign(new Error("conflict"), { conflictKey });
}

export function isConflict(error: unknown): boolean {
  if (error === 409) return true;
  if (!error || typeof error !== "object") return false;
  const info = error as { code?: unknown; message?: unknown; status?: unknown; statusCode?: unknown };
  return info.message === "conflict" || info.code === "conflict"
    || [info.status, info.statusCode, info.code].some(code => code === 409 || code === "409");
}

export function conflictCopyKey(key: string): string {
  return `conflict/${key}/${Date.now()}-${crypto.randomUUID()}`;
}

export function revision(value: unknown, minimum = 1): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) throw new Error("invalid_revision");
  return value;
}

export function validateOptions(options?: WriteOptions) {
  if (options?.expectedRev !== undefined) revision(options.expectedRev, 0);
}

export function checkedRow(row: StoredValue | null): StoredValue | null {
  if (row === null) return null;
  if (typeof row?.value !== "string") throw new Error("invalid_storage_record");
  return { value: row.value, rev: revision(row.rev) };
}

export const PART_PREFIX = "goat-novel/parts/";
export const MAX_VALUE_BYTES = 256 * 1024;
export const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
export const utf8 = new TextEncoder();
