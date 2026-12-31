export interface TextChapter { title: string; text: string }

const marker = /^(?:(?:제\s*)?(\d{1,5})\s*(?:화|장|회|편)|(?:chapter|episode|ep\.?)\s+(\d{1,5})|(프롤로그|에필로그|외전|후일담|prologue|epilogue))(?=$|\s|[:：.·–—-])/iu;

export function detectChapterTitle(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 160) return null;
  const clean = trimmed.replace(/^#{1,6}\s*/u, "").replace(/\s+#+$/u, "");
  const match = marker.exec(clean);
  if (!match) return /^#{1,6}\s+\S/u.test(trimmed) || /^\d{1,5}\.\s+\S/u.test(clean) ? clean : null;
  const label = match[3] ?? `제${match[1] ?? match[2]}화`;
  const rest = clean.slice(match[0].length).trim();
  if (/^\.\d/u.test(rest)) return null;
  const suffix = rest.replace(/^[:：.·–—-]\s*/u, "");
  return suffix ? `${label} · ${suffix}` : label;
}

export function collectChapters(lines: Iterable<{ line: string; heading?: string | null }>): TextChapter[] {
  const chapters: TextChapter[] = [];
  let title = "";
  const body: string[] = [];
  function finish() {
    const text = body.join("\n").trim();
    if (title || text) chapters.push({ title: title || `제${chapters.length + 1}화`, text });
    body.length = 0;
  }
  for (const { line, heading } of lines) {
    if (heading) {
      finish();
      title = heading;
    } else body.push(line);
  }
  finish();
  return chapters;
}

export function splitChapters(input: string): TextChapter[] {
  function* lines() {
    for (const line of input.split(/\r\n?|\n/u)) yield { line, heading: detectChapterTitle(line) };
  }
  return collectChapters(lines());
}
