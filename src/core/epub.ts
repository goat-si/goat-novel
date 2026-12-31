import type { TextChapter } from "./split.ts";
import { readZip, validatePath } from "./zip.ts";

type Files = Map<string, Uint8Array>;
type Attributes = Map<string, string>;
interface Visitor {
  open?(tag: string, attrs: Attributes, parent: string): void;
  close?(tag: string): void;
  text?(value: string): void;
}

const entities = new Map(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", middot: "·",
  colon: ":", sol: "/", Tab: "\t", NewLine: "\n",
}));

function unescapeXml(value: string): string {
  return value.replace(/&(#x[\da-f]{1,8}|#\d{1,10}|[a-z]{2,16});/giu, (whole, name: string) => {
    if (!name.startsWith("#")) return entities.get(name) ?? whole;
    const n = Number(name.slice(1).replace(/^x/iu, "0x"));
    if (!n || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new Error("Invalid EPUB character");
    return String.fromCodePoint(n);
  });
}

function required(files: Files, name: string): string {
  const data = files.get(name);
  if (!data) throw new Error("Missing EPUB resource");
  const encoding = data[0] === 255 && data[1] === 254 ? "utf-16le"
    : data[0] === 254 && data[1] === 255 ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(data);
}

// Parse a small XML subset without creating DOM objects, resolving external
// entities or using an HTML parser that can initiate resource requests.
function visit(xml: string, root: string, visitor: Visitor) {
  const stack: string[] = [];
  const tag = /<(\/?)([a-z_][\w.:-]*)/iyu;
  const attribute = /\s+([a-z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/iyu;
  const end = /\s*(\/?)>/yu;
  const local = (name: string) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();
  const malformed = () => new Error("Malformed or unsupported EPUB XML");
  let seenRoot = false;
  let elements = 0;
  let at = 0;
  while (at < xml.length) {
    if (xml[at] !== "<") {
      const next = xml.indexOf("<", at);
      const text = xml.slice(at, next < 0 ? xml.length : next);
      if (stack.length) visitor.text?.(unescapeXml(text));
      else if (text.trim()) throw malformed();
      at += text.length;
      continue;
    }
    const comment = xml.startsWith("<!--", at);
    const cdata = xml.startsWith("<![CDATA[", at);
    if (comment || cdata || xml.startsWith("<?", at)) {
      const stop = comment ? "-->" : cdata ? "]]>" : "?>";
      const until = xml.indexOf(stop, at + (comment ? 4 : cdata ? 9 : 2));
      if (until < 0 || (cdata && !stack.length)) throw malformed();
      if (cdata) visitor.text?.(xml.slice(at + 9, until));
      at = until + stop.length;
      continue;
    }
    if (!seenRoot && xml.startsWith("<!DOCTYPE", at)) {
      const until = xml.indexOf(">", at);
      if (until < 0 || /[\[<]/u.test(xml.slice(at + 9, until))) throw malformed();
      at = until + 1;
      continue;
    }
    tag.lastIndex = at;
    const match = tag.exec(xml);
    if (!match) throw malformed();
    const name = match[2]!;
    const key = local(name);
    at = tag.lastIndex;
    if (match[1]) {
      end.lastIndex = at;
      const close = end.exec(xml);
      if (!close || close[1] || stack.pop() !== name) throw malformed();
      visitor.close?.(key);
      at = end.lastIndex;
      continue;
    }
    if (++elements > 250_000 || stack.length >= 128) throw malformed();
    if (!stack.length) {
      if (seenRoot || key !== root) throw malformed();
      seenRoot = true;
    }
    const attrs: Attributes = new Map();
    while (true) {
      end.lastIndex = at;
      const final = end.exec(xml);
      if (final) {
        visitor.open?.(key, attrs, local(stack.at(-1) ?? ""));
        if (final[1]) visitor.close?.(key);
        else stack.push(name);
        at = end.lastIndex;
        break;
      }
      attribute.lastIndex = at;
      const pair = attribute.exec(xml);
      if (!pair || attrs.size >= 128 || attrs.has(pair[1]!)) throw malformed();
      attrs.set(pair[1]!, unescapeXml(pair[2] ?? pair[3]!));
      at = attribute.lastIndex;
    }
  }
  if (!seenRoot || stack.length) throw malformed();
}

function resource(base: string, href: string): string {
  const path = decodeURIComponent(href.split(/[?#]/u, 1)[0]!);
  if (!path || path.startsWith("/") || /[:\\\x00-\x1f]/u.test(path)) throw new Error("Unsafe EPUB link");
  const parts = base.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === ".") continue;
    if (part === "..") {
      if (parts.pop() === undefined) throw new Error("EPUB link leaves archive");
    } else parts.push(part);
  }
  const resolved = parts.join("/");
  validatePath(resolved);
  return resolved;
}

// Apply the same final filter to metadata, headings and prose, after joining
// inline spans. Discard markup-shaped text left by CDATA or escaped tags.
function clean(value: string): string {
  return unescapeXml(value)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, "")
    .replace(/<\s*(?:[\w.-]+:)?(script|style|iframe|object|svg|math|template)\b[^>]*>[\s\S]*?(?:<\/\s*(?:[\w.-]+:)?\1\s*>|$)/giu, "")
    .replace(/<\/?[a-z!][^<>]*(?:>|$)/giu, "")
    .replace(/\bon[a-z][\w:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s]*)/giu, "")
    .replace(/(?:[a-z][a-z\d+.-]{0,31}\s*:\s*\/\/|\/\/|www\.|(?:https?|javascript|vbscript|data|blob|file|mailto|tel|ftp|about):)\S*/giu, "")
    .replace(/[^\S\n]+/gu, " ").replace(/ *\n */gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
}

const inline = new Set("a abbr b bdi bdo big cite code del dfn em i ins kbd mark q ruby rb rp rt rtc s samp small span strike strong sub sup time tt u var wbr".split(" "));
const blocks = new Set("address article aside blockquote center dd div dl dt figure figcaption footer header hgroup hr li main ol p pre section table tbody td tfoot th thead tr ul".split(" "));
const heading = /^h[1-6]$/u;

function readPage(xml: string, chapters: TextChapter[]) {
  const chunks: string[] = [];
  const title: string[] = [];
  let inBody = false;
  let depth = 0;
  let inHeading = false;
  let skip = 0;
  let label = "";
  function finish() {
    const text = clean(chunks.join(""));
    if (text) chapters.push({ title: label || `제${chapters.length + 1}화`, text });
    chunks.length = 0;
  }
  visit(xml, "html", {
    open(tag, attrs, parent) {
      depth++;
      if (!inBody) {
        if (depth === 2 && tag === "body" && parent === "html") inBody = true;
        return;
      }
      if (skip || attrs.has("hidden") || attrs.get("aria-hidden") === "true") {
        skip++;
      } else if (heading.test(tag) && !inHeading) {
        finish();
        inHeading = true;
      } else if (tag === "br") {
        (inHeading ? title : chunks).push("\n");
      } else if (blocks.has(tag)) {
        chunks.push("\n\n");
      } else if (!inline.has(tag)) skip++;
    },
    text(value) {
      if (inBody && !skip) (inHeading ? title : chunks).push(value.replace(/\s+/gu, " "));
    },
    close(tag) {
      depth--;
      if (!inBody) return;
      if (skip) skip--;
      else if (tag === "body") inBody = false;
      else if (heading.test(tag)) {
        label = clean(title.join(""));
        title.length = 0;
        inHeading = false;
      } else if (blocks.has(tag)) chunks.push("\n\n");
    },
  });
  finish();
}

interface Item { href: string; media: string; nav: boolean }

function readPackage(xml: string) {
  const manifest = new Map<string, Item>();
  const spine: string[] = [];
  const metadata = new Map<string, string>();
  let field = "";
  let skip = 0;
  const chunks: string[] = [];
  visit(xml, "package", {
    open(tag, attrs, parent) {
      if (skip) skip++;
      else if (field) {
        if (!inline.has(tag)) skip++;
      } else if (parent === "metadata" && (tag === "title" || tag === "creator")) {
        field = tag;
      } else if (parent === "manifest" && tag === "item") {
        const id = attrs.get("id");
        const href = attrs.get("href");
        if (!id || !href || manifest.has(id)) throw new Error("Invalid EPUB manifest");
        const nav = !!attrs.get("properties")?.split(/\s+/u).includes("nav");
        manifest.set(id, { href, media: attrs.get("media-type") ?? "", nav });
      } else if (parent === "spine" && tag === "itemref" && attrs.get("linear") !== "no") {
        spine.push(attrs.get("idref") ?? "");
      } else if (!(tag === "package" && !parent) && !(parent === "package" && ["metadata", "manifest", "spine"].includes(tag))) {
        skip++;
      }
    },
    text(value) {
      if (field && !skip) chunks.push(value);
    },
    close(tag) {
      if (skip) skip--;
      else if (field === tag) {
        if (!metadata.has(field)) metadata.set(field, clean(chunks.join("")));
        chunks.length = 0;
        field = "";
      }
    },
  });
  return { manifest, spine, title: metadata.get("title") || "가져온 소설", author: metadata.get("creator") || "작가 미상" };
}

export async function parseEpub(bytes: Uint8Array): Promise<{ title: string; author: string; chapters: TextChapter[] }> {
  const files = await readZip(bytes);
  if (required(files, "mimetype") !== "application/epub+zip") throw new Error("Invalid EPUB mimetype");
  let path = "";
  visit(required(files, "META-INF/container.xml"), "container", {
    open(tag, attrs, parent) {
      if (!path && tag === "rootfile" && parent === "rootfiles") path = resource("", attrs.get("full-path") ?? "");
    },
  });
  if (!path) throw new Error("Missing EPUB package");
  const { title, author, spine, manifest } = readPackage(required(files, path));
  const chapters: TextChapter[] = [];
  const seen = new Set<string>();
  for (const id of spine) {
    const item = manifest.get(id);
    if (!item) throw new Error("Missing EPUB spine item");
    if (item.nav || !["application/xhtml+xml", "text/html"].includes(item.media)) continue;
    const name = resource(path, item.href);
    if (seen.has(name)) continue;
    seen.add(name);
    readPage(required(files, name), chapters);
  }
  if (!chapters.length) throw new Error("EPUB has no readable chapters");
  return { title, author, chapters };
}
