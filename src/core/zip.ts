import { Inflate } from "fflate";

const MiB = 1024 * 1024;
const MAX_ARCHIVE = 160 * MiB;
const MAX_ENTRY = 32 * MiB;
const MAX_ENTRIES = 12_000;
const names = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function check(valid: boolean): void {
  if (!valid) throw new Error("Invalid or oversized EPUB archive");
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(byte ^ crc) & 255]!;
  return ~crc >>> 0;
}

export function validatePath(path: string): void {
  check(path.length > 0 && path.length <= 4096 && !/[:\\\x00-\x1f\x7f]|%(?:00|2e|2f|3a|5c|25)/iu.test(path));
  check(path.split("/").every(part => !!part && part !== "." && part !== ".."));
}

interface Entry {
  name: string;
  offset: number;
  end: number;
  payload: Uint8Array;
  size: number;
  crc: number;
  method: number;
}

function directory(bytes: Uint8Array): Entry[] {
  check(bytes.length >= 22 && bytes.length <= MAX_ARCHIVE);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (offset: number) => view.getUint16(offset, true);
  const dword = (offset: number) => view.getUint32(offset, true);

  let end = bytes.length - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && (dword(end) !== 0x06054b50 || end + 22 + word(end + 20) !== bytes.length)) end--;
  check(end >= first && dword(end + 4) === 0);
  const count = word(end + 10);
  const start = dword(end + 16);
  check(count > 0 && count <= MAX_ENTRIES && word(end + 8) === count && start + dword(end + 12) === end);

  const seen = new Set<string>();
  const result: Entry[] = [];
  let total = 0;
  let pos = start;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && dword(pos) === 0x02014b50 && word(pos + 34) === 0);
    const flags = word(pos + 8);
    const method = word(pos + 10);
    const crc = dword(pos + 16);
    const packed = dword(pos + 20);
    const size = dword(pos + 24);
    const length = word(pos + 28);
    const offset = dword(pos + 42);
    const next = pos + 46 + length + word(pos + 30) + word(pos + 32);
    total += size;
    check(next <= end && size <= MAX_ENTRY && total <= MAX_ARCHIVE && length <= 4096);
    check((flags & ~0x080e) === 0 && (method === 0 ? size === packed : method === 8 && packed >= 2));

    const rawName = bytes.subarray(pos + 46, pos + 46 + length);
    const name = names.decode(rawName);
    const key = name.replace(/\/$/u, "");
    validatePath(key);
    check(!seen.has(key) && (name === key || size === 0));
    seen.add(key);

    check(offset + 30 <= start && dword(offset) === 0x04034b50);
    check(word(offset + 6) === flags && word(offset + 8) === method && word(offset + 26) === length);
    const data = offset + 30 + length + word(offset + 28);
    let after = data + packed;
    check(after <= start && rawName.every((byte, j) => byte === bytes[offset + 30 + j]));
    const descriptor = !!(flags & 8);
    const expected = [crc, packed, size];
    expected.forEach((value, j) => {
      const local = dword(offset + 14 + 4 * j);
      check(local === value || (descriptor && local === 0));
    });
    if (descriptor) {
      check(after + 12 <= start);
      if (dword(after) === 0x08074b50 && crc !== 0x08074b50) after += 4;
      check(after + 12 <= start && expected.every((value, j) => dword(after + 4 * j) === value));
      after += 12;
    }
    result.push({ name, offset, end: after, payload: bytes.subarray(data, data + packed), size, crc, method });
    pos = next;
  }
  check(pos === end);
  result.sort((a, b) => a.offset - b.offset);
  for (const [i, entry] of result.entries()) {
    check(entry.offset === (i === 0 ? 0 : result[i - 1]!.end));
  }
  check(result.at(-1)!.end === start);
  return result;
}

async function inflate(payload: Uint8Array, size: number): Promise<Uint8Array> {
  // Feed small slices so a single transform cannot enqueue the entire output
  // before the reader gets to enforce the entry's declared byte budget.
  let decoder: DecompressionStream;
  const output = new Uint8Array(size);
  let used = 0;
  try {
    decoder = new DecompressionStream("deflate-raw");
  } catch {
    // Older WebViews lack raw DEFLATE. Apply the same limit per input
    // slice so even an incorrect length with a valid prefix CRC is rejected.
    const inflater = new Inflate(chunk => {
      check(used + chunk.length <= size);
      output.set(chunk, used);
      used += chunk.length;
    });
    for (let i = 0; i < payload.length; i += 1024) {
      inflater.push(payload.subarray(i, i + 1024), i + 1024 >= payload.length);
    }
    check(used === size);
    return output;
  }
  let cursor = 0;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (cursor === payload.length) return controller.close();
      const chunk = new Uint8Array(payload.subarray(cursor, cursor + 1024));
      cursor += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const reader = stream.pipeThrough(decoder).getReader();
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (used + chunk.value.length > size) {
        await reader.cancel();
        throw new Error("Oversized EPUB entry");
      }
      output.set(chunk.value, used);
      used += chunk.value.length;
    }
  } finally {
    reader.releaseLock();
  }
  check(used === size);
  return output;
}

export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const entry of directory(bytes)) {
    const data = entry.method === 0 ? entry.payload : await inflate(entry.payload, entry.size);
    if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error("EPUB checksum mismatch");
    files.set(entry.name, data);
  }
  return files;
}
