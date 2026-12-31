import { cloneBook, makeChapter, paragraphsFor, type Book, type SceneStage, type StoryBible } from "./model.ts";
import { validBible } from "./library.ts";
import { boundary } from "./reader.ts";

export function countKoreanCharacters(text: string) {
  let withSpaces = 0, withoutSpaces = 0;
  for (const char of text) {
    withSpaces++;
    if (!/\s/u.test(char)) withoutSpaces++;
  }
  return { withSpaces, withoutSpaces, manuscriptPages: Math.ceil(withSpaces / 200) };
}

export function change(book: Book, edit: (draft: Book) => void): Book {
  const draft = cloneBook(book);
  delete draft.agentEditAt;
  delete draft.agentChapterIndex;
  edit(draft);
  draft.rev++;
  draft.updatedAt = Date.now();
  return draft;
}

export function replaceChapterText(book: Book, index: number, text: string): Book {
  return change(book, next => {
    const chapter = next.chapters[index];
    if (!chapter) throw new Error("chapter_not_found");
    const previous = chapter.paragraphs;
    const lines = paragraphsFor(text);
    const cursor = next.readingCursor;
    if (index <= cursor.chapterIndex) {
      const limit = index === cursor.chapterIndex ? cursor.paragraphIndex : previous.length;
      for (let i = 0; i <= limit; i++) {
        const before = previous[i], after = lines[i];
        if (before === after) continue;
        let offset = 0;
        const end = index === cursor.chapterIndex && i === limit ? cursor.charOffset : Infinity;
        while (offset < end && before?.[offset] !== undefined && before[offset] === after?.[offset]) offset++;
        const paragraphIndex = Math.min(i, lines.length - 1);
        const p = lines[paragraphIndex]!;
        next.readingCursor = { chapterIndex: index, paragraphIndex, charOffset: boundary(p, after === undefined ? p.length : offset) };
        break;
      }
    }
    chapter.paragraphs = lines;
    for (const scene of chapter.scenes) scene.start = Math.min(scene.start, lines.length - 1);
    for (const note of next.notes) {
      if (note.chapterIndex !== index) continue;
      const original = note.paragraphIndex;
      if (note.quote && !lines[original]?.includes(note.quote)) {
        const moved = lines.findIndex(line => line.includes(note.quote));
        if (moved !== -1) note.paragraphIndex = moved;
      }
      note.paragraphIndex = Math.min(note.paragraphIndex, lines.length - 1);
    }
    for (const mark of next.bookmarks) {
      if (mark.chapterIndex !== index) continue;
      mark.paragraphIndex = Math.min(mark.paragraphIndex ?? 0, lines.length - 1);
      mark.charOffset = Math.min(mark.charOffset ?? 0, lines[mark.paragraphIndex]!.length);
    }
  });
}

export function appendScene(book: Book, chapterIndex: number, input: { title: string; text: string; stage: SceneStage; beat?: string }): Book {
  return change(book, next => {
    const chapter = next.chapters[chapterIndex];
    if (!chapter) throw new Error("chapter_not_found");
    const { title, stage, beat, text } = input;
    const start = chapter.paragraphs.length;
    chapter.scenes.push({ id: crypto.randomUUID(), title, stage, beat, start, updatedAt: Date.now() });
    chapter.paragraphs = chapter.paragraphs.concat(paragraphsFor(text));
    if (chapterIndex < next.readingCursor.chapterIndex) {
      next.readingCursor = { chapterIndex, paragraphIndex: start, charOffset: 0 };
    }
    next.agentEditAt = Date.now();
    next.agentChapterIndex = chapterIndex;
  });
}

export type Entry = StoryBible[keyof StoryBible][number];
export function upsertBible(book: Book, section: keyof StoryBible, entry: Entry): Book {
  return change(book, draft => {
    const list: Entry[] = draft.bible[section];
    const at = list.findIndex(item => item.id === entry.id);
    list[at === -1 ? list.length : at] = structuredClone(entry);
    if (!validBible(draft.bible)) throw new Error("invalid_entry");
  });
}

export function splitChapter(book: Book, index: number, at: number): Book {
  return change(book, draft => {
    const left = draft.chapters[index];
    if (!left || !Number.isSafeInteger(at) || at <= 0 || at >= left.paragraphs.length) throw new Error("invalid_split");
    const right = makeChapter(left.title + " · 이어서", "", index + 1);
    right.paragraphs = left.paragraphs.splice(at);
    const scenes = left.scenes.filter(s => s.start >= at).map(s => ({ ...s, start: s.start - at }));
    left.scenes = left.scenes.filter(s => s.start < at);
    right.scenes = scenes[0]?.start === 0 ? scenes : [...right.scenes, ...scenes];
    draft.chapters.splice(index + 1, 0, right);
    for (const pos of [draft.readingCursor, ...draft.notes, ...draft.bookmarks]) {
      if (pos.chapterIndex === index && (pos.paragraphIndex ?? 0) >= at) {
        pos.chapterIndex++;
        pos.paragraphIndex = pos.paragraphIndex! - at;
      } else if (pos.chapterIndex > index) pos.chapterIndex++;
    }
  });
}

export function mergeChapters(book: Book, index: number): Book {
  return change(book, draft => {
    const left = draft.chapters[index], right = draft.chapters[index + 1];
    if (!left || !right) throw new Error("invalid_merge");
    const shift = left.paragraphs.length;
    left.paragraphs = left.paragraphs.concat(right.paragraphs);
    left.scenes = left.scenes.concat(right.scenes.map(s => ({ ...s, start: s.start + shift })));
    draft.chapters.splice(index + 1, 1);
    for (const pos of [draft.readingCursor, ...draft.notes, ...draft.bookmarks]) {
      if (pos.chapterIndex === index + 1) pos.paragraphIndex = (pos.paragraphIndex ?? 0) + shift;
      if (pos.chapterIndex > index) pos.chapterIndex--;
    }
  });
}
