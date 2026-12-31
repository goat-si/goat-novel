import { decodeText, NotTextError } from "./decode.ts";
import { collectChapters, detectChapterTitle } from "./split.ts";
import type { Encoding } from "./model.ts";

function plain(line: string): string {
  return line
    .replace(/!?\[([^\]]{0,2048})\]\((?:[^()\n]|\([^()\n]*\))*\)/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/(\*{1,3}|_{1,3}|~~)([^\s*_~](?:[^*_~]*[^\s*_~])?)\1/gu, "$2");
}

function* markdownLines(input: string[]) {
  let fence = "";
  for (let i = 0; i < input.length; i++) {
    const line = input[i]!;
    const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      else yield { line };
    } else if (marker) {
      fence = marker;
    } else {
      const atx = /^ {0,3}#{1,6}[ \t]+(.+)$/u.exec(line)?.[1];
      const underline = !atx && line.trim() && /^ {0,3}(?:=+|-+)[ \t]*$/u.test(input[i + 1] ?? "");
      if (atx || underline) {
        if (underline) i++;
        const title = plain(atx?.trim().replace(/[ \t]+#+$/u, "") ?? line).trim();
        yield { line: title, heading: title };
      } else {
        const unmarked = line.replace(/^ {0,3}(?:>|[*+-]|\d+[.)])[ \t]+/u, "");
        const text = plain(unmarked);
        yield { line: text, heading: unmarked === line ? detectChapterTitle(text) : null };
      }
    }
  }
}

export function parseMarkdown(bytes: Uint8Array, forced?: Encoding) {
  const decoded = decodeText(bytes, forced);
  const chapters = collectChapters(markdownLines(decoded.text.split(/\r\n?|\n/u)));
  if (!chapters.length) throw new NotTextError("empty");
  return { ...decoded, chapters };
}
