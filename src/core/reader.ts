import type { Book, ReadingCursor } from "./model.ts";

export function validCursor(book: Book, cursor: ReadingCursor): boolean {
  if (!cursor) return false;
  const { chapterIndex, paragraphIndex, charOffset } = cursor;
  if (![chapterIndex, paragraphIndex, charOffset].every(n => Number.isSafeInteger(n) && n >= 0)) return false;
  const text = book.chapters[chapterIndex]?.paragraphs[paragraphIndex];
  return text !== undefined && charOffset <= text.length;
}

export function boundary(text: string, at: number): number {
  return at > 0 && /[\uD800-\uDBFF]/.test(text[at - 1]!) ? at - 1 : at;
}

export function sliceSpoilerSafe(book: Book, cursor = book.readingCursor) {
  if (!validCursor(book, cursor)) throw new Error("invalid_cursor");
  const { chapterIndex, paragraphIndex, charOffset } = cursor;
  const chapters = book.chapters.slice(0, chapterIndex + 1).map((chapter, index) => {
    const paragraphs = chapter.paragraphs.slice(0, index === chapterIndex ? paragraphIndex + 1 : undefined);
    if (index === chapterIndex) {
      const line = paragraphs[paragraphIndex]!;
      paragraphs[paragraphIndex] = line.slice(0, boundary(line, charOffset));
    }
    return { title: chapter.title, paragraphs };
  });
  return { chapters };
}

export interface Excerpt {
  bookId: string;
  rev: number;
  start: ReadingCursor;
  end: ReadingCursor;
}

export function selectedText(book: Book, range: Excerpt, safe: boolean): string {
  const { start, end } = range;
  if (book.id !== range.bookId || range.rev !== book.rev || !validCursor(book, start) || !validCursor(book, end)
    || start.chapterIndex !== end.chapterIndex || start.paragraphIndex > end.paragraphIndex) return "";
  const chapter = (safe ? sliceSpoilerSafe(book) : book).chapters[start.chapterIndex];
  if (!chapter) return "";
  return chapter.paragraphs.slice(start.paragraphIndex, end.paragraphIndex + 1).map((p, i) => {
    const from = i === 0 ? start.charOffset : 0;
    const to = i + start.paragraphIndex === end.paragraphIndex ? Math.min(p.length, end.charOffset) : p.length;
    return p.slice(from, boundary(p, to));
  }).join("\n\n").trim();
}

export function readableNotes(book: Book) {
  const { chapters } = sliceSpoilerSafe(book);
  return book.notes.filter(note => {
    const chapter = chapters[note.chapterIndex];
    const line = chapter?.paragraphs[note.paragraphIndex];
    if (!chapter || line === undefined || !note.quote) return false;
    const parts = note.quote.split("\n\n");
    const offset = note.offset ?? line.indexOf(parts[0]!);
    if (offset < 0) return false;
    const visible = chapter.paragraphs.slice(note.paragraphIndex, note.paragraphIndex + parts.length).join("\n\n");
    return visible.startsWith(note.quote, offset);
  });
}
