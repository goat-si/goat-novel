import { activeBook, type Library } from "./library.ts";

export class History {
  private past: Library[] = [];
  private future: Library[] = [];
  private group?: string;
  private edited = 0;

  record(current: Library, group?: string) {
    const now = Date.now();
    if (!group || group !== this.group || now - this.edited > 900) {
      this.past.push(current);
      if (this.past.length > 60) this.past.shift();
    }
    this.group = group;
    this.edited = now;
    this.future = [];
  }

  move(current: Library, direction: "undo" | "redo"): Library | undefined {
    const undo = direction === "undo";
    const target = (undo ? this.past : this.future).pop();
    if (!target) return;
    this.group = undefined;
    (undo ? this.future : this.past).push(current);
    return { ...target, books: target.books.map(book => {
      const previous = current.books.find(b => b.id === book.id);
      if (previous === book) return book;
      const { agentEditAt, agentChapterIndex, ...rest } = book;
      return { ...rest, rev: Math.max(previous?.rev ?? 0, book.rev) + 1, updatedAt: Date.now() };
    }) };
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}

export function sidebarRows(library: Library) {
  const current = activeBook(library);
  return [current, ...library.books.filter(b => b.id !== current.id)].slice(0, 5).map(book => {
    const { chapterIndex, paragraphIndex, charOffset } = book.readingCursor;
    const chapter = book.chapters[chapterIndex]!;
    const draft = chapter.scenes.some(s => s.stage !== "기록" && (s.beat || s.stage !== "설계"));
    const unread = chapterIndex < book.chapters.length - 1 || paragraphIndex < chapter.paragraphs.length - 1
      || charOffset < chapter.paragraphs[paragraphIndex]!.length;
    return { id: book.id, title: book.title.slice(0, 200), subtitle: chapter.title.slice(0, 300),
      active: book === current, openSlot: "tab" as const, payload: { bookId: book.id },
      ...((draft || unread) && { dotColor: "neutral" as const }) };
  });
}
