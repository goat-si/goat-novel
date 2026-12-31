import { expect, it } from "vitest";
import { seedBook } from "../../src/core/seed.ts";
import { activeBook, createSeedLibrary, newBook, parseLibrary, replaceBook } from "../../src/core/library.ts";
import { selectedText, sliceSpoilerSafe } from "../../src/core/reader.ts";
import { appendScene, change, countKoreanCharacters, mergeChapters, replaceChapterText, splitChapter, upsertBible } from "../../src/core/writer.ts";
import { chapterText } from "../../src/core/model.ts";
import { History, sidebarRows } from "../../src/core/history.ts";
import { exportMarkdown, exportText } from "../../src/core/export.ts";
import { splitChapters } from "../../src/core/split.ts";

it("projects only chapter titles and the exclusive prefix at every UTF-16 position", () => {
  const book = seedBook();
  const text = "밤🌊바다😃z";
  book.chapters[1]!.paragraphs = ["past",text,"AFTER"];
  book.chapters[2]!.title = "AFTER";
  book.chapters[1]!.scenes[0]!.beat = "AFTER";
  book.notes[0]!.body = "AFTER";
  book.bible.characters[0]!.name = "AFTER";
  for (let offset = 0; offset <= text.length; ++offset) {
    const cursor = { chapterIndex:1, paragraphIndex:1, charOffset:offset };
    const prefix = sliceSpoilerSafe(book,cursor);
    const expected = text.slice(0,offset).replace(/[\uD800-\uDBFF]$/, "");
    expect(prefix.chapters).toHaveLength(2);
    expect(prefix.chapters[1]).toEqual({title:"두 번째 문",paragraphs:["past",expected]});
    expect(JSON.stringify(prefix)).not.toContain("AFTER");
    book.readingCursor = cursor;
    const selection = { bookId:book.id, rev:book.rev, start:{...cursor,paragraphIndex:0,charOffset:1},
      end:{...cursor,paragraphIndex:2,charOffset:5} };
    expect(selectedText(book,selection,true)).toBe(("ast\n\n" + expected).trim());
    expect(selectedText(book,{...selection,rev:0},true)).toBe("");
  }
  for (const field of ["chapterIndex","paragraphIndex","charOffset"]) {
    for (const invalid of [-1,0.5,NaN,Infinity,999]) {
      expect(() => sliceSpoilerSafe(book, { ...book.readingCursor, [field]:invalid })).toThrow("invalid_cursor");
    }
  }
});

it("keeps novel, notes, scenes, reading boundary and bookmark anchors across a split and merge", () => {
  const book = seedBook();
  book.readingCursor = {chapterIndex:1,paragraphIndex:5,charOffset:7};
  book.bookmarks[0]!.chapterIndex = 1;
  book.bookmarks[0]!.paragraphIndex = 4;
  const split = splitChapter(book,1,3);
  expect(split.chapters).toHaveLength(4);
  expect(split.readingCursor).toEqual({chapterIndex:2,paragraphIndex:2,charOffset:7});
  expect(split.notes[1]).toMatchObject({chapterIndex:2,paragraphIndex:1});
  expect(split.bookmarks[0]).toMatchObject({chapterIndex:2,paragraphIndex:1});
  const merged = mergeChapters(split,1);
  expect(merged.chapters[1]!.paragraphs).toEqual(book.chapters[1]!.paragraphs);
  expect(merged.readingCursor).toEqual(book.readingCursor);
  expect(merged.notes).toEqual(book.notes);
  expect(merged.bookmarks).toEqual(book.bookmarks);
  expect(() => splitChapter(book,1,0)).toThrow();
  expect(() => mergeChapters(book,2)).toThrow();
});

it("retains line breaks, counts Unicode and exports the same scene exactly once", () => {
  const book = replaceChapterText(seedBook(),1,"  원고\n\n\n\n새 장면\n");
  expect(chapterText(book.chapters[1]!)).toBe("  원고\n\n\n\n새 장면\n");
  expect(sliceSpoilerSafe(book).chapters[1]?.paragraphs).toEqual([""]);
  const next = appendScene(book,1,{text:"추가 단락",title:"새 장면",stage:"다듬기",beat:"파도"});
  expect(exportMarkdown(next)).toContain("# 두 번째 문");
  for (const exportBook of [exportText,exportMarkdown]) expect(exportBook(next).split("추가 단락")).toHaveLength(2);
  expect(countKoreanCharacters("가 🌊\n나")).toEqual({withSpaces:5,withoutSpaces:3,manuscriptPages:1});
  expect(countKoreanCharacters("한".repeat(201)).manuscriptPages).toBe(2);
});

it("retains a planted clue and a character knowledge edit as separate reversible transactions", () => {
  const lib = createSeedLibrary(), h = new History();
  const first = activeBook(lib);
  const next = upsertBible(first,"characters",{...first.bible.characters[0]!,knowledge:{단서:"모름"}});
  const second = replaceBook(lib,next);
  h.record(lib);
  h.record(second);
  const latest = replaceBook(second,upsertBible(next,"foreshadowing",{...next.bible.foreshadowing[0]!,status:"resolved",resolvedIn:"제3장"}));
  expect(activeBook(parseLibrary(JSON.parse(JSON.stringify(latest)))).bible.foreshadowing[0]!.status).toBe("resolved");
  const undo = h.move(latest,"undo")!;
  expect(activeBook(undo).bible).toEqual(next.bible);
  expect(activeBook(undo).rev).toBeGreaterThan(activeBook(latest).rev);
  const redo = h.move(undo,"redo")!;
  expect(activeBook(redo).bible).toEqual(activeBook(latest).bible);
  expect(activeBook(redo).rev).toBeGreaterThan(activeBook(undo).rev);
  expect(() => upsertBible(next,"characters",first.bible.items[0]!)).toThrow();
  expect(() => parseLibrary({...lib,books:[first,{}]})).toThrow();
});

it("publishes bounded rows and strips scene, note and author-only text", () => {
  const library = createSeedLibrary();
  for (let i=0; i<6; i++) library.books.push(newBook({title:"소설".repeat(200),author:"",format:"txt",encoding:"utf-8",broken:0,chapters:[{title:"시작",text:"마지막"}]}));
  const rows = sidebarRows(library);
  expect(rows).toHaveLength(5);
  expect(rows[0]).toMatchObject({active:true,subtitle:"두 번째 문",dotColor:"neutral"});
  expect(rows[1]!.title).toHaveLength(200);
  const done = change(library.books[1]!, b => { b.readingCursor.charOffset = 3; });
  expect(sidebarRows({version:1,books:[done],activeId:done.id})[0]).not.toHaveProperty("dotColor");
  expect(JSON.stringify(rows)).not.toContain("모래의 출처");
});

it("accepts free-form hash headings in plain text as well as Markdown", () => {
  expect(splitChapters("# 밤 산책\n걷다\n## 새벽\n돌아오다")).toEqual([{title:"밤 산책",text:"걷다"},{title:"새벽",text:"돌아오다"}]);
});
