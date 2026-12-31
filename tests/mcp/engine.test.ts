import { describe, expect, it, vi } from "vitest";
import { activeBook, createSeedLibrary, type Library } from "../../src/core/library.ts";
import { createEngine, type NovelToolHost } from "../../src/mcp/engine.ts";

function setup() {
  let library = createSeedLibrary();
  const book = activeBook(library);
  book.readingCursor = { chapterIndex: 0, paragraphIndex: 0, charOffset: 3 };
  book.chapters[0]!.paragraphs = ["abc隐藏", "隐藏"];
  book.chapters[1]!.title = "隐藏";
  let rev = 81;
  const commit = vi.fn<NovelToolHost["commit"]>(async (next: Library, expected) => {
    if (expected !== rev) throw new Error("conflict");
    library = next;
    return { library, rev: ++rev };
  });
  const host = { getLibrary: () => library, getRev: () => rev, commit };
  return { ...createEngine(host), book: () => activeBook(library), commit };
}

it("slices before matching or building snippets and detaches read results and error details", async () => {
  const { call, book } = setup();
  const chapter = await call("read_chapter", { chapterIndex: 0 }) as { paragraphs: string[]; readingCursor: { charOffset: number } };
  expect(chapter).toMatchObject({ text: "abc", paragraphs: ["abc"], rev: 81, spoilerSafe: true });
  chapter.paragraphs[0] = "mutated";
  chapter.readingCursor.charOffset = 99;
  expect(book().readingCursor.charOffset).toBe(3);
  expect(book().chapters[0]!.paragraphs[0]).toBe("abc隐藏");
  await expect(call("search_book", { query: "ABC" })).resolves.toMatchObject({ matches: [{ excerpt: "abc" }], rev: 81 });
  await expect(call("search_book", { query: "隐藏" })).resolves.toMatchObject({ matches: [] });
  await expect(call("search_book", { query: "隐藏", spoilerSafe: false, limit: 1 })).resolves.toMatchObject({ matches: [{ excerpt: "abc隐藏" }] });
  const error = await call("read_chapter", { chapterIndex: 1 }).catch(e => e) as { code: string; details: { readingCursor: { charOffset: number } } };
  expect(error.code).toBe("spoiler_blocked");
  expect(JSON.stringify(error)).not.toContain("隐藏");
  error.details.readingCursor.charOffset = 0;
  expect(book().readingCursor.charOffset).toBe(3);
  book().readingCursor.charOffset = -1;
  await expect(call("search_book", { query: "隐藏" })).rejects.toMatchObject({ code: "invalid_cursor" });
});

const note = { chapterIndex: 0, paragraphIndex: 0, quote: "abc", body: "확인" };
const add = { action: "add", expectedRev: 81, note };
const character = { id: "another", name: "선영", description: "친구", aliases: ["영"], knowledge: { key: "비밀" } };
const upsert = { section: "characters", entry: character, expectedRev: 81 };

describe("invalid requests never reach commit", () => {
  it.each([
    ["list_books", null], ["list_books", { constructor: 1 }], ["list_books", JSON.parse('{"__proto__":true}')],
    ["read_chapter", Object.create({ chapterIndex: 0 })], ["read_chapter", { chapterIndex: 0.2 }],
    ["read_chapter", { chapterIndex: Number.MAX_SAFE_INTEGER + 1 }], ["search_book", { query: " " }],
    ["search_book", { query: "a", limit: 0 }], ["read_chapter", { chapterIndex: 0, spoilerSafe: "false" }],
    ["append_scene", { chapterIndex: 0, text: "  " }], ["append_scene", { chapterIndex: 0, text: "a", stage: "done" }],
    ["write_chapter", { chapterIndex: 0, text: "a" }],
    ["upsert_bible_entry", { ...upsert, entry: { ...character, knowledge: { key: 1 } } }],
    ["upsert_bible_entry", { ...upsert, entry: { ...character, aliases: [99] } }],
    ["upsert_bible_entry", { ...upsert, section: "foreshadowing" }],
    ["manage_notes", { action: "add", expectedRev: 81 }], ["manage_notes", { action: "remove", expectedRev: 81 }],
    ["manage_notes", { ...add, action: "update" }], ["manage_notes", { action: "add", note }],
    ["manage_notes", { ...add, note: { ...note, paragraphIndex: 99 } }],
    ["manage_notes", { ...add, note: { ...note, quote: "wrong" } }],
    ["manage_notes", { ...add, note: { ...note, kind: "marker" } }],
    ["manage_notes", { ...add, note: { ...note, body: " " } }],
  ] as const)("rejects %s %j", async (name, args) => {
    const { call, commit } = setup();
    await expect(call(name, args)).rejects.toMatchObject({ code: "invalid_args" });
    expect(commit).not.toHaveBeenCalled();
  });
});

it("anchors notes, preserves creation time, rejects duplicate or absent targets and detaches results", async () => {
  const { call, book } = setup();
  const args = { ...add, noteId: "margin" };
  const before = book().notes.length;
  const result = await call("manage_notes", args) as { notes: { body: string }[] };
  result.notes.at(-1)!.body = "edited";
  const original = book().notes.at(-1)!;
  expect(original).toMatchObject({ ...note, id: "margin", offset: 0, kind: "note" });
  await expect(call("manage_notes", { ...args, expectedRev: 82 })).rejects.toMatchObject({ code: "invalid_args" });
  await expect(call("manage_notes", { ...args, action: "update", expectedRev: 82, noteId: "absent" })).rejects.toMatchObject({ code: "not_found" });
  await call("manage_notes", { ...args, action: "update", expectedRev: 82, note: { ...note, body: "", kind: "highlight" } });
  expect(book().notes.at(-1)).toMatchObject({ createdAt: original.createdAt, kind: "highlight" });
  await call("manage_notes", { action: "remove", noteId: "margin", expectedRev: 83 });
  expect(book().notes).toHaveLength(before);
});

it("supports all Bible sections without retaining input or output references", async () => {
  const { call, book } = setup();
  const input = structuredClone(upsert);
  const pending = call("upsert_bible_entry", input);
  input.entry.aliases.push("changed");
  const result = await pending as typeof upsert;
  result.entry.knowledge.key = "changed";
  const read = await call("read_bible", { section: "characters" }) as { section: typeof character[] };
  read.section.at(-1)!.aliases.push("changed");
  expect(book().bible.characters.at(-1)).toEqual(character);
  const clue = { id: "c", title: "흔적", plantedIn: "1", status: "planted" };
  await call("upsert_bible_entry", { section: "foreshadowing", entry: clue, expectedRev: 82 });
  expect(book().bible.foreshadowing.at(-1)).toEqual(clue);
  let rev = 83;
  for (const section of ["items", "locations", "timeline"] as const) {
    const entry = { id: "key", name: "열쇠", description: "문" };
    await call("upsert_bible_entry", { section, entry, expectedRev: rev++ });
    expect(book().bible[section].at(-1)).toEqual(entry);
  }
});

it("marks chapter edits and surfaces commit-time conflicts", async () => {
  const { call, book, commit } = setup();
  await call("write_chapter", { chapterIndex: 1, text: "수정", expectedRev: 81 });
  expect(book()).toMatchObject({ agentChapterIndex: 1, agentEditAt: expect.any(Number) });
  await call("append_scene", { chapterIndex: 0, text: "추가", title: "밤", beat: "첫눈", stage: "검사" });
  expect(book()).toMatchObject({ agentChapterIndex: 0, agentEditAt: expect.any(Number) });
  expect(book().chapters[0]!.scenes.at(-1)).toMatchObject({ title: "밤", beat: "첫눈", stage: "검사" });
  const before = structuredClone(book());
  commit.mockRejectedValueOnce(new Error("conflict"));
  await expect(call("append_scene", { chapterIndex: 0, text: "lost" })).rejects.toMatchObject({ code: "conflict" });
  expect(book()).toEqual(before);
});
