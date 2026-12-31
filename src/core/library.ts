import { makeChapter, STAGES, type Book, type StoryBible } from "./model.ts";
import { seedBook } from "./seed.ts";
import { validCursor } from "./reader.ts";
import type { ImportedBook } from "./import.ts";

export interface Library { version: 1; revision?: number; books: Book[]; activeId: string }

export function createSeedLibrary(): Library {
  const book = seedBook();
  return { version: 1, books: [book], activeId: book.id };
}

export function newBook(source: ImportedBook): Book {
  const { title, author, format, encoding, chapters } = source;
  return {
    id: crypto.randomUUID(), title, author, format, encoding,
    chapters: chapters.map(({ title, text }, index) => makeChapter(title, text, index)),
    readingCursor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
    notes: [], bookmarks: [], bible: { characters: [], items: [], locations: [], timeline: [], foreshadowing: [] },
    updatedAt: Date.now(), rev: 1,
  };
}

const text = (value: unknown): value is string => typeof value === "string";
const name = (value: unknown): value is string => text(value) && value.trim().length > 0;
const integer = (value: number) => Number.isSafeInteger(value) && value >= 0;
const identified = (list: { id: string }[]) => Array.isArray(list) && list.every(row => name(row?.id))
  && list.length === new Set(list.map(item => item.id)).size;

export function validBible(bible: StoryBible) {
  if (!bible) return false;
  const { characters, foreshadowing, items, locations, timeline } = bible;
  return identified(characters) && characters.every(c => name(c.name) && text(c.description)
    && Array.isArray(c.aliases) && c.aliases.every(text) && c.knowledge && typeof c.knowledge === "object"
    && !Array.isArray(c.knowledge) && Object.values(c.knowledge).every(text))
    && identified(foreshadowing) && foreshadowing.every(f => name(f.title) && text(f.plantedIn)
      && ["planted", "resolved"].includes(f.status) && (f.resolvedIn === undefined || text(f.resolvedIn)))
    && [items, locations, timeline].every(list => identified(list) && list.every(e => name(e.name)
      && text(e.description) && (e.status === undefined || text(e.status))));
}

function validBook(book: Book): boolean {
  return name(book.title) && text(book.author) && integer(book.rev) && integer(book.updatedAt)
    && ["txt", "epub", "md"].includes(book.format)
    && ["utf-8", "utf-16le", "utf-16be", "euc-kr", "cp949"].includes(book.encoding)
    && identified(book.chapters) && book.chapters.every(ch => text(ch.title) && Array.isArray(ch.paragraphs)
      && ch.paragraphs.length > 0 && ch.paragraphs.every(text) && identified(ch.scenes) && ch.scenes.length > 0
      && ch.scenes.every(s => STAGES.includes(s.stage) && integer(s.start) && s.start < ch.paragraphs.length
        && text(s.title) && integer(s.updatedAt) && (s.beat === undefined || text(s.beat))))
    && validCursor(book, book.readingCursor) && validBible(book.bible)
    && identified(book.notes) && book.notes.every(n => validCursor(book, { ...n, charOffset: 0 })
      && text(n.quote) && text(n.body) && ["note", "highlight"].includes(n.kind) && integer(n.createdAt)
      && ["amber", "rose", "blue"].includes(n.color) && (n.offset === undefined || integer(n.offset)))
    && identified(book.bookmarks) && book.bookmarks.every(b => text(b.label) && integer(b.createdAt)
      && validCursor(book, { chapterIndex: b.chapterIndex, paragraphIndex: b.paragraphIndex ?? 0, charOffset: b.charOffset ?? 0 }));
}

export function parseLibrary(input: unknown): Library {
  const library = input as Library;
  if ((library?.revision !== undefined && !integer(library.revision)) || library?.version !== 1 || !identified(library.books) || !library.books.every(validBook)
    || !library.books.some(b => b.id === library.activeId)) throw new Error("invalid_library");
  return library;
}

export function activeBook(library: Library, bookId = library.activeId): Book {
  const book = library.books.find(item => item.id === bookId);
  if (!book) throw new Error("book_not_found");
  return book;
}

export function replaceBook(library: Library, next: Book): Library {
  return { ...library, books: library.books.map(book => book.id === next.id ? next : book) };
}

export function bibleSection(book: Book, section?: keyof StoryBible): unknown {
  return section ? book.bible[section] : book.bible;
}
