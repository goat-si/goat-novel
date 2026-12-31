import { deflateSync, inflateSync } from "fflate";
import { parseLibrary, type Library } from "../core/library.ts";
import { checkedRow, PART_PREFIX, MAX_TOTAL_BYTES, MAX_VALUE_BYTES, utf8, type NovelStorage } from "./types.ts";

const HEAD_SIZE = MAX_VALUE_BYTES - 1024;
const CODEC = "novel-deflate-v1";
const MAX_PARTS = MAX_TOTAL_BYTES / MAX_VALUE_BYTES;
const MAX_UNPACKED = 64 * 1024 * 1024;

interface Manifest {
  codec: typeof CODEC;
  id: string;
  bytes: number;
  digest: string;
  count: number;
  head: string;
}

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

function base64(bytes: Uint8Array) {
  const blocks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    blocks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(blocks.join(""));
}

function partKey(id: string, index: number) {
  return `${PART_PREFIX}${id}/${index}`;
}

export async function encode(library: Library) {
  const json = JSON.stringify(parseLibrary(library));
  const bytes = utf8.encode(json);
  const parts = new Map<string, string>();
  if (bytes.length <= MAX_VALUE_BYTES) return { root: json, parts };
  if (bytes.length > MAX_UNPACKED) throw new Error("library_too_large");

  // Ordinary compressed manuscripts fit in the root. Larger versions own their
  // own immutable parts, so a stale writer can keep its entire version.
  const packed = base64(deflateSync(bytes, { level: 1 }));
  if (packed.length > MAX_TOTAL_BYTES) throw new Error("quota_exceeded");
  const id = crypto.randomUUID();
  for (let i = HEAD_SIZE; i < packed.length; i += MAX_VALUE_BYTES) {
    parts.set(partKey(id, parts.size), packed.slice(i, i + MAX_VALUE_BYTES));
  }
  const manifest: Manifest = {
    codec: CODEC, id, bytes: bytes.length, digest: await digest(bytes),
    count: parts.size, head: packed.slice(0, HEAD_SIZE),
  };
  const root = JSON.stringify(manifest);
  let size = root.length;
  for (const [key, value] of parts) size += key.length + value.length;
  if (size > MAX_TOTAL_BYTES) throw new Error("quota_exceeded");
  return { root, parts };
}

function parseRoot(value: string): Library | Manifest {
  let parsed;
  try { parsed = JSON.parse(value); }
  catch (cause) { throw new Error("invalid_library", { cause }); }
  if (parsed?.codec !== CODEC) return parseLibrary(parsed);
  const { id, bytes, digest, count, head } = parsed;
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)
    || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_UNPACKED
    || typeof digest !== "string" || !Number.isSafeInteger(count) || count < 0 || count > MAX_PARTS
    || typeof head !== "string" || head.length > HEAD_SIZE) throw new Error("invalid_library_manifest");
  return { codec: CODEC, id, bytes, digest, count, head };
}

export async function decode(storage: NovelStorage, value: string) {
  const root = parseRoot(value);
  const parts = new Map<string, number>();
  if (!("codec" in root)) return { library: root, parts };
  let packed = root.head;
  for (let index = 0; index < root.count; index++) {
    const key = partKey(root.id, index);
    const row = checkedRow(await storage.getWithRev(key));
    if (!row) throw new Error("missing_library_part");
    if (row.value.length > MAX_VALUE_BYTES) throw new Error("invalid_library_part");
    parts.set(key, row.rev);
    packed += row.value;
  }
  const binary = atob(packed);
  const compressed = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) compressed[i] = binary.charCodeAt(i);
  const bytes = inflateSync(compressed, { out: new Uint8Array(root.bytes + 1) });
  if (bytes.length !== root.bytes || await digest(bytes) !== root.digest) throw new Error("damaged_library");
  const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return { library: parseLibrary(JSON.parse(json)), parts };
}
