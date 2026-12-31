import { decodeText } from "./decode.ts";
import { parseEpub } from "./epub.ts";
import { parseMarkdown } from "./markdown.ts";
import { splitChapters, type TextChapter } from "./split.ts";
import type { BookFormat, Encoding } from "./model.ts";

export interface ImportedBook {
  title: string;
  author: string;
  format: BookFormat;
  encoding: Encoding;
  broken: number;
  chapters: TextChapter[];
}

function parsePlainText(bytes: Uint8Array) {
  const parsed = decodeText(bytes);
  return { ...parsed, chapters: splitChapters(parsed.text) };
}

export async function parseBookBytes(bytes: Uint8Array, name: string): Promise<ImportedBook> {
  if (/\.epub$/iu.test(name)) {
    const epub = await parseEpub(bytes);
    return { ...epub, format: "epub", encoding: "utf-8", broken: 0 };
  }
  const markdown = /\.(?:md|markdown)$/iu.test(name);
  const parsed = markdown ? parseMarkdown(bytes) : parsePlainText(bytes);
  return {
    title: name.replace(/\.(?:txt|md|markdown)$/iu, "") || "가져온 원고",
    author: "",
    format: markdown ? "md" : "txt",
    encoding: parsed.encoding,
    broken: parsed.broken,
    chapters: parsed.chapters,
  };
}
