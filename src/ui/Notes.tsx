import { useState } from "react";
import { Highlighter, MessageSquareText, Pencil, Trash2 } from "lucide-react";
import type { MarginNote } from "../core/model.ts";
import { readableNotes } from "../core/reader.ts";
import { change } from "../core/writer.ts";
import { IconButton, Sheet, type StudioProps } from "./Common.tsx";

export function Notes({ studio, book, index, author }: StudioProps & { author: boolean }) {
  const [editing, setEditing] = useState<MarginNote>();
  const notes = (author ? book.notes : readableNotes(book)).filter(n => n.chapterIndex === index);
  return <aside className="notes">
    <h3>여백 메모 <small>{notes.length}</small></h3>
    {!notes.length && <p>읽기 화면에서 문장을 선택하면 메모를 남길 수 있어요.</p>}
    {notes.map(note => <div className="note" key={note.id}>
      <small>{note.kind === "highlight" ? <Highlighter /> : <MessageSquareText />}{note.paragraphIndex + 1}문단</small>
      <blockquote><mark className={note.color}>{note.quote}</mark></blockquote>
      {note.body && <p>{note.body}</p>}
      <div><IconButton icon={Pencil} label="메모 편집" onClick={() => setEditing(note)} />
        <IconButton icon={Trash2} label="메모 삭제" onClick={() => studio.edit(change(book, b => {
          b.notes = b.notes.filter(n => n.id !== note.id);
        }))} /></div>
    </div>)}
    {editing && <Sheet title="메모 편집" close={() => setEditing(undefined)}><form onSubmit={e => {
      e.preventDefault();
      const body = String(new FormData(e.currentTarget).get("body")).trim();
      if (!book.notes.some(n => JSON.stringify(n) === JSON.stringify(editing))) {
        return studio.notify("메모가 바뀌었어요. 원래 내용을 다시 확인해 주세요.");
      }
      const accepted = studio.edit(change(book, draft => {
        const note = draft.notes.find(n => n.id === editing.id);
        if (note) note.body = body;
      }));
      if (accepted) setEditing(undefined);
    }}>
      <blockquote>{editing.quote}</blockquote>
      <label>내용<textarea name="body" defaultValue={editing.body} required /></label>
      <button className="primary">저장</button>
    </form></Sheet>}
  </aside>;
}
