import type { Encoding, ParsedText } from "./model.ts";

export class NotTextError extends Error {
  readonly reason: "not-text" | "empty";
  constructor(reason: "not-text" | "empty") {
    super(reason);
    this.reason = reason;
    this.name = "NotTextError";
  }
}

const binaryMagic = /^(?:\x89PNG\r\n\x1a\n|GIF8[79]a|\xff\xd8\xff|PK[\x03\x05\x07][\x04\x06\x08]|\x7fELF|MZ[\x00-\x1f\x80-\xff]|%PDF-|\x1f\x8b|7z\xbc\xaf\x27\x1c)/u;
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u;
let koreanPairs: Uint16Array | undefined;

// Some ICU builds expose only KS X 1001 through TextDecoder. Fill the UHC
// slots in code-point order, excluding the 2,350 already assigned syllables.
function buildKoreanPairs(): Uint16Array {
  const table = new Uint16Array(65536);
  const decoder = new TextDecoder("euc-kr");
  const row = new Uint8Array(188);
  const assigned = new Set<number>();
  for (let high = 0xa1; high <= 0xfe; high++) {
    for (let i = 0; i < 94; i++) {
      row[2 * i] = high;
      row[2 * i + 1] = 0xa1 + i;
    }
    const decoded = decoder.decode(row);
    for (let i = 0; i < 94; i++) {
      const code = decoded.charCodeAt(i);
      table[high * 256 + 0xa1 + i] = code;
      if (code >= 0xac00 && code <= 0xd7a3) assigned.add(code);
    }
  }
  if (assigned.size !== 2350) throw new Error("Unsupported Korean character set");
  let syllable = 0xac00;
  for (let high = 0x81; high <= 0xc6; high++) {
    const end = high < 0xa1 ? 0xfe : 0xa0;
    for (let low = 0x41; low <= end; low++) {
      if ((low > 0x5a && low < 0x61) || (low > 0x7a && low < 0x81)) continue;
      while (assigned.has(syllable)) syllable++;
      if (syllable > 0xd7a3) return table;
      table[high * 256 + low] = syllable++;
    }
  }
  return table;
}

function korean(bytes: Uint8Array): ParsedText {
  const pairs = koreanPairs ??= buildKoreanPairs();
  const block = new Uint16Array(8192);
  const chunks: string[] = [];
  let used = 0;
  let broken = 0;
  let encoding: Encoding = "euc-kr";
  for (let i = 0; i < bytes.length; i++) {
    const high = bytes[i]!;
    let code = high;
    if (high >= 128) {
      const low = bytes[i + 1] ?? 0;
      code = pairs[high * 256 + low] || 0xfffd;
      if (code === 0xfffd) broken++;
      else {
        if (high < 0xa1 || low < 0xa1) encoding = "cp949";
        i++;
      }
    }
    block[used++] = code;
    if (used === block.length) {
      chunks.push(String.fromCharCode(...block));
      used = 0;
    }
  }
  chunks.push(String.fromCharCode(...block.subarray(0, used)));
  return { text: chunks.join(""), encoding, broken };
}

function unicode(bytes: Uint8Array, encoding: Encoding): ParsedText {
  const text = new TextDecoder(encoding).decode(bytes);
  let broken = 0;
  for (let i = text.indexOf("�"); i !== -1; i = text.indexOf("�", i + 1)) broken++;
  return { text, encoding, broken };
}

function utf16Evidence(bytes: Uint8Array, little: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let ascii = 0;
  let hangul = 0;
  let invalid = 0;
  const length = Math.min(4096, bytes.length / 2);
  for (let i = 0; i < length; i++) {
    const c = view.getUint16(i * 2, little);
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c <= 126)) ascii++;
    else if (c >= 0xac00 && c <= 0xd7a3) hangul++;
    else if (c < 32 || c >= 0xfffe) invalid++;
  }
  return { ascii, hangul, length, score: ascii * 4 + hangul - invalid * 5 };
}

function detect(bytes: Uint8Array): ParsedText {
  const utf8 = unicode(bytes, "utf-8");
  const suspicious = controls.test(utf8.text) || !utf8.text.trim();
  if (!suspicious && (!utf8.broken || isValidUtf8(bytes))) return utf8;

  const legacy = korean(bytes);
  if (!(bytes.length % 2)) {
    const le = utf16Evidence(bytes, true);
    const be = utf16Evidence(bytes, false);
    const best = le.score > be.score ? le : be;
    const other = best === le ? be : le;
    // Pure Hangul can also be valid EUC-KR. Prefer a clean legacy decode
    // unless we see aligned ASCII or a clear decoding error in the alternative.
    const aligned = best.ascii > other.ascii && (best.ascii >= 2 || best.length <= 4 || best.hangul > 0);
    const koreanOnly = best.hangul >= best.length * 0.75 && best.hangul > other.hangul
      && (legacy.broken || controls.test(legacy.text) || /[a-zA-Z]/u.test(legacy.text));
    if (best.score > other.score && (aligned || koreanOnly)) {
      return unicode(bytes, best === le ? "utf-16le" : "utf-16be");
    }
  }
  if ((legacy.broken < utf8.broken || (suspicious && !legacy.broken)) && !controls.test(legacy.text)) return legacy;
  return utf8;
}

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function decodeText(bytes: Uint8Array, forced?: Encoding): ParsedText {
  if (!bytes.length) throw new NotTextError("empty");
  const header = String.fromCharCode(...bytes.subarray(0, 8));
  if (binaryMagic.test(header)) throw new NotTextError("not-text");
  const encoding = forced ?? (header.startsWith("\xef\xbb\xbf") ? "utf-8"
    : header.startsWith("\xff\xfe") ? "utf-16le" : header.startsWith("\xfe\xff") ? "utf-16be" : undefined);
  const parsed = !encoding ? detect(bytes)
    : encoding === "cp949" || encoding === "euc-kr" ? { ...korean(bytes), encoding }
    : unicode(bytes, encoding);
  if (controls.test(parsed.text) || (!forced && parsed.broken > Math.max(2, parsed.text.length * 0.08))) {
    throw new NotTextError("not-text");
  }
  if (!parsed.text.trim()) throw new NotTextError("empty");
  return parsed;
}
