import { activeBook, bibleSection, replaceBook, type Library } from "../core/library.ts";
import { exportMarkdown, exportText } from "../core/export.ts";
import { readableNotes, sliceSpoilerSafe } from "../core/reader.ts";
import { appendScene, replaceChapterText, upsertBible, type Entry } from "../core/writer.ts";
import type { Book, SceneStage, StoryBible } from "../core/model.ts";
import { isConflict } from "../storage/types.ts";
import { editNotes } from "./notes.ts";
import { NAMESPACE, TOOLS, toolDefinition, type ToolDefinition } from "./schemas.ts";
import { invalid, ToolError, validate } from "./validation.ts";

export { ToolError };

export interface NovelToolHost {
  getLibrary(): Library;
  getRev(): number;
  commit(next: Library, expectedRev: number): Promise<{ library: Library; rev: number }>;
}

export interface McpEngine {
  readonly tools: readonly ToolDefinition[];
  call(name: string, args?: unknown): Promise<unknown>;
}

function search(chapters: ReturnType<typeof sliceSpoilerSafe>["chapters"], query: string, limit: number) {
  const needle = query.toLowerCase();
  const matches = [];
  for (const [chapterIndex, chapter] of chapters.entries()) {
    for (const [paragraphIndex, paragraph] of chapter.paragraphs.entries()) {
      if (!paragraph.toLowerCase().includes(needle)) continue;
      matches.push({ chapterIndex, paragraphIndex, title: chapter.title, excerpt: paragraph.slice(0, 240) });
      if (matches.length === limit) return matches;
    }
  }
  return matches;
}

type ToolName = typeof TOOLS[number]["name"];

function applyNote(book: Book, args: Record<string, unknown>, safe: boolean) {
  const input = args.note as Parameters<typeof editNotes>[3];
  const target = (args.noteId as string | undefined) ?? input?.id;
  const next = editNotes(book, args.action as string, target, input);
  if (!safe) return { next, notes: next.notes };
  const before = book.notes.find(n => n.id === target);
  const edited = args.action === "add" ? next.notes.at(-1) : next.notes.find(n => n.id === target);
  const notes = readableNotes(next);
  if ((before && !readableNotes(book).includes(before)) || (edited && !notes.includes(edited))) {
    throw new ToolError("spoiler_blocked", "That note is beyond the reading cursor.");
  }
  return { next, notes };
}

async function invoke(host: NovelToolHost, name: ToolName, args: Record<string, unknown>) {
  const library = host.getLibrary();
  const rev = host.getRev();
  if (name === "list_books") {
    return {
      rev, activeId: library.activeId,
      books: library.books.map(book => ({
        id: book.id, title: book.title, author: book.author, chapters: book.chapters.length,
        chapterIndex: book.readingCursor.chapterIndex, updatedAt: book.updatedAt,
        draftCount: book.chapters.reduce((count, chapter) => count + chapter.scenes.length, 0),
      })),
    };
  }
  const book = activeBook(library, args.bookId as string | undefined);
  const bookId = book.id;
  const chapterIndex = args.chapterIndex as number;
  const spoilerSafe = args.spoilerSafe !== false;
  const section = args.section as keyof StoryBible;
  switch (name) {
    case "read_chapter": {
      const source = spoilerSafe ? sliceSpoilerSafe(book) : book;
      const chapter = source.chapters[chapterIndex];
      if (!chapter) {
        if (spoilerSafe && chapterIndex < book.chapters.length) {
          throw new ToolError("spoiler_blocked", "That chapter is past the reading cursor.", { readingCursor: book.readingCursor });
        }
        throw new ToolError("not_found", "Chapter not found");
      }
      return {
        bookId, chapterIndex, rev, spoilerSafe, title: chapter.title, paragraphs: chapter.paragraphs,
        text: chapter.paragraphs.join("\n\n"), readingCursor: book.readingCursor,
      };
    }
    case "search_book": {
      const query = (args.query as string).trim();
      if (!query) invalid("Search phrase is empty");
      const source = spoilerSafe ? sliceSpoilerSafe(book) : book;
      const matches = search(source.chapters, query, (args.limit as number | undefined) ?? 20);
      return { bookId, query, matches, spoilerSafe, rev };
    }
    case "read_bible":
      return { bookId, section: bibleSection(book, section), rev };
    case "export_manuscript": {
      const format = args.format ?? "txt";
      return { bookId, format, content: format === "md" ? exportMarkdown(book) : exportText(book), rev };
    }
    case "manage_notes":
      if (args.action === "list") {
        if (args.note || args.noteId !== undefined) invalid("List does not take a note or noteId");
        return { bookId, notes: args.spoilerSafe === false ? book.notes : readableNotes(book), rev };
      }
  }

  const expected = args.expectedRev ?? (name === "append_scene" ? rev : undefined);
  if (expected === undefined) invalid("expectedRev is required for this write");
  if (expected !== rev) throw new ToolError("conflict", "Read the latest revision and retry.", { currentRev: rev });

  async function save(next: Book) {
    const saved = await host.commit(replaceBook(library, next), rev);
    return { bookId, rev: saved.rev };
  }
  switch (name) {
    case "manage_notes": {
      const { next, notes } = applyNote(book, args, spoilerSafe);
      return { ...await save(next), notes };
    }
    case "upsert_bible_entry": {
      const next = upsertBible(book, section, args.entry as Entry);
      return { ...await save(next), entry: args.entry };
    }
    case "write_chapter":
    case "append_scene": {
      const text = args.text as string;
      if (!text.trim()) invalid("Manuscript text is empty");
      const next = name === "write_chapter" ? replaceChapterText(book, chapterIndex, text) :
        appendScene(book, chapterIndex, {
          title: (args.title as string | undefined)?.trim() || "새 장면",
          text, stage: (args.stage as SceneStage | undefined) ?? "쓰기", beat: args.beat as string | undefined,
        });
      next.agentEditAt = Math.max(Date.now(), (book.agentEditAt ?? 0) + 1);
      next.agentChapterIndex = chapterIndex;
      return {
        ...await save(next), chapterIndex, agentChapterIndex: chapterIndex, agentEditAt: next.agentEditAt,
        ...(name === "append_scene" ? { scene: next.chapters[chapterIndex]!.scenes.at(-1) } : {}),
      };
    }
  }
}

function normalizeError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (isConflict(error)) return new ToolError("conflict", "The library changed while writing.");
  if (error instanceof Error) {
    switch (error.message) {
      case "book_not_found": return new ToolError("not_found", "Book not found");
      case "chapter_not_found": return new ToolError("not_found", "Chapter not found");
      case "invalid_cursor": return new ToolError("invalid_cursor", "Reading cursor is invalid");
      case "invalid_entry": return new ToolError("invalid_args", "Invalid Story Bible entry");
    }
  }
  return new ToolError("tool_failed", "The tool could not complete the request.");
}

export function createEngine(host: NovelToolHost): McpEngine {
  return {
    tools: structuredClone(TOOLS),
    async call(name, args = {}) {
      if (typeof name !== "string") invalid("Tool name must be a string");
      const tool = toolDefinition(name.startsWith(NAMESPACE + ".") ? name.slice(NAMESPACE.length + 1) : name);
      if (!tool) throw new ToolError("unknown_tool", "Unknown Novel tool");
      try {
        return structuredClone(await invoke(host, tool.name, validate(tool.inputSchema, args)));
      } catch (error) {
        throw normalizeError(error);
      }
    },
  };
}

export async function callForMcp(engine: McpEngine, name: string, args: unknown) {
  try {
    const value = await engine.call(name, args);
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  } catch (error) {
    const failure = normalizeError(error);
    const text = JSON.stringify({ error: failure.code, message: failure.message, ...failure.details });
    return { content: [{ type: "text", text }], isError: true };
  }
}
