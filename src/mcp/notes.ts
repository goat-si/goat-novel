import type { Book, MarginNote } from "../core/model.ts";
import { change } from "../core/writer.ts";
import { invalid, ToolError } from "./validation.ts";

type NoteInput = Pick<MarginNote, "chapterIndex" | "paragraphIndex" | "quote" | "body">
  & Partial<Pick<MarginNote, "id" | "offset" | "kind" | "color">>;

export function editNotes(book: Book, action: string, noteId?: string, note?: NoteInput): Book {
  if (noteId !== undefined && note?.id !== undefined && noteId !== note.id) invalid("Conflicting note IDs");
  const id = noteId ?? note?.id ?? (action === "add" ? crypto.randomUUID() : "");
  if (!id.trim()) invalid("A note ID is required");
  const index = book.notes.findIndex(item => item.id === id);
  const previous = book.notes[index];
  if (action === "add" && previous) invalid("Note ID is already in use");
  if (action !== "add" && !previous) throw new ToolError("not_found", "Note not found");
  if (action === "remove") {
    if (note) invalid("Remove takes a noteId only");
    return change(book, draft => draft.notes.splice(index, 1));
  }
  if (!note) invalid("A note is required");
  const paragraph = book.chapters[note.chapterIndex]?.paragraphs[note.paragraphIndex];
  if (paragraph === undefined || !note.quote.trim()) invalid("A quote in the selected paragraph is required");
  const offset = note.offset ?? paragraph.indexOf(note.quote);
  if (offset < 0 || !paragraph.startsWith(note.quote, offset)) invalid("The quote does not match the paragraph");
  const kind = note.kind ?? previous?.kind ?? "note";
  if (kind === "note" && !note.body.trim()) invalid("A note needs text");
  return change(book, draft => {
    draft.notes[previous ? index : draft.notes.length] = {
      ...note, id, offset, kind, color: note.color ?? previous?.color ?? "amber", createdAt: previous?.createdAt ?? Date.now(),
    };
  });
}
