import { useEffect, useMemo, useRef, useState } from "react";
import { BookMarked, Bookmark, ChevronLeft, ChevronRight, Highlighter, MessageSquarePlus, PenLine, Send } from "lucide-react";
import { usePagination } from "./pagination.ts";
import { selectedText, type Excerpt } from "../core/reader.ts";
import type { MarginNote, ReadingCursor } from "../core/model.ts";
import { change } from "../core/writer.ts";
import { Coast, IconButton, Sheet, type Settings, type StudioProps } from "./Common.tsx";

function position(node: Node, offset: number, root: HTMLElement, chapterIndex: number): ReadingCursor | undefined {
  const container = node instanceof Element ? node : node.parentElement;
  const p = container?.closest<HTMLElement>("p[data-paragraph]");
  if (!p || !root.contains(p)) return;
  const r = document.createRange();
  r.selectNodeContents(p);
  r.setEnd(node, offset);
  return { chapterIndex, paragraphIndex: Number(p.dataset.paragraph), charOffset: r.toString().length };
}

function marked(text: string, notes: MarginNote[]) {
  const ranges = notes.map(note => {
    const quote = note.quote;
    const at = note.offset !== undefined && text.startsWith(quote, note.offset) ? note.offset : text.indexOf(quote);
    return { ...note, start: at, end: at + quote.length };
  }).filter(r => r.start >= 0 && r.end > r.start).sort((a, b) => a.start - b.start);
  const children = [];
  let from = 0;
  for (const n of ranges) {
    if (n.end <= from) continue;
    if (from < n.start) children.push(text.slice(from,n.start));
    children.push(<mark key={n.id} className={n.color}>{text.slice(Math.max(from,n.start), n.end)}</mark>);
    from = n.end;
  }
  children.push(text.slice(from));
  return children;
}

interface ReaderProps extends StudioProps {
  prefs: Settings;
  spread: boolean;
  jump(index: number): void;
  write(): void;
  active: boolean;
}
export function Reader({ studio, book, index, prefs, spread, jump, write, active }: ReaderProps) {
  const chapter = book.chapters[index]!;
  const frame = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<{ selection: Excerpt; x: number; y: number }>();
  const [draft, setDraft] = useState<{ range: Excerpt; quote: string }>();
  const cursor = book.readingCursor;
  const bookmarked = book.bookmarks.some(m => m.chapterIndex === index);
  const go = (paragraphIndex: number, charOffset: number) => {
    studio.edit(change(book, b => { b.readingCursor = { chapterIndex: index, paragraphIndex, charOffset }; }), "cursor");
  };

  const layout = useMemo(() => ({ chapter, notes: book.notes, prefs, spread }), [chapter, book.notes, prefs, spread]);
  const { page, last, turn } = usePagination(frame, cursor, index, layout, go, jump);
  const highlights = useMemo(() => {
    const map = new Map<number, MarginNote[]>();
    for (const note of book.notes) {
      if (note.chapterIndex !== index) continue;
      note.quote.split("\n\n").forEach((quote, i) => {
        const at = note.paragraphIndex + i;
        if (!quote) return;
        const list = map.get(at) ?? [];
        list.push({ ...note, quote, offset: i ? 0 : note.offset });
        map.set(at, list);
      });
    }
    return map;
  }, [book.notes, index]);

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open],.bible")
        || (e.target as HTMLElement)?.closest("input,textarea,select,button") || !window.getSelection()?.isCollapsed) return;
      if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); turn(1); }
      if (e.key === "ArrowLeft") turn(-1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  useEffect(() => {
    function selection() {
      const sel = window.getSelection(), node = frame.current;
      if (!sel?.rangeCount || sel.isCollapsed || !node) return setPick(undefined);
      const r = sel.getRangeAt(0);
      const start = position(r.startContainer, r.startOffset, node, index);
      const end = position(r.endContainer, r.endOffset, node, index);
      if (!start || !end) return setPick(undefined);
      const rect = r.getBoundingClientRect();
      setPick({ selection: { bookId: book.id, rev: book.rev, start, end },
        x: Math.max(12, Math.min(window.innerWidth - 332, rect.left)), y: Math.max(8, rect.top - 66) });
    }
    document.addEventListener("selectionchange", selection);
    return () => document.removeEventListener("selectionchange", selection);
  }, [book.id, book.rev, index]);

  function annotate(range: Excerpt, body: string, original?: string) {
    const current = original === undefined ? range : { ...range, rev: book.rev };
    const quote = selectedText(book, current, false);
    if (!quote || (original !== undefined && original !== quote)) return studio.notify("원고에서 문장을 다시 선택해 주세요.");
    const saved = studio.edit(change(book, b => b.notes.push({ id: crypto.randomUUID(), quote, body,
      chapterIndex: index, paragraphIndex: range.start.paragraphIndex, offset: range.start.charOffset,
      createdAt: Date.now(), kind: body ? "note" : "highlight", color: "amber" })));
    if (saved) { setDraft(undefined); setPick(undefined); window.getSelection()?.removeAllRanges(); }
  }

  function toggleBookmark() {
    studio.edit(change(book, b => {
      if (bookmarked) b.bookmarks = b.bookmarks.filter(m => m.chapterIndex !== index);
      else b.bookmarks.push({ id: crypto.randomUUID(), chapterIndex: index, label: chapter.title,
        ...(cursor.chapterIndex === index && { paragraphIndex: cursor.paragraphIndex, charOffset: cursor.charOffset }), createdAt: Date.now() });
    }));
  }
  const lastLine = chapter.paragraphs.length - 1;
  const complete = cursor.chapterIndex === index && cursor.paragraphIndex === lastLine && cursor.charOffset === chapter.paragraphs[lastLine]!.length;
  const saved = cursor.chapterIndex === index ? cursor.paragraphIndex : -1;
  return <main className="reader">
    <div className="paper" data-spread={spread} data-agent-edit={active}>
      <div className="running"><span>{book.title}</span><span>{chapter.title}</span>
        <IconButton label={bookmarked ? "책갈피 해제" : "책갈피 추가"} icon={Bookmark} aria-pressed={bookmarked} onClick={toggleBookmark} /></div>
      <div className="columns" ref={frame}>
        <div className="chapter-opening"><small>제 {index+1} 장</small>
          <h1>{chapter.title}</h1>{book.id === "demo-novel" && <Coast />}</div>
        {chapter.paragraphs.map((p, i) => <p key={i} data-paragraph={i} data-current={i === saved}
          onClick={e => {
            if (!window.getSelection()?.isCollapsed) return;
            const point = document.caretPositionFromPoint?.(e.clientX, e.clientY);
            const pos = point && position(point.offsetNode, point.offset, frame.current!, index);
            if (pos?.paragraphIndex === i) go(i, pos.charOffset);
          }}>{marked(p, highlights.get(i) ?? [])}</p>)}
        <button className="finish" aria-pressed={complete} onClick={() => go(lastLine, chapter.paragraphs[lastLine]!.length)}>
          <BookMarked />{complete ? "이 장을 다 읽었어요" : "여기까지 읽음"}</button>
      </div>
      <div className="folios"><span>{page * (spread ? 2 : 1) + 1}</span>{spread && <span>{page * 2 + 2}</span>}</div>
    </div>
    <footer className="reader-foot">
      <span className="position" title="본문을 누르면 읽은 위치가 바뀝니다">읽은 곳　{cursor.chapterIndex+1}장 {cursor.paragraphIndex+1}문단</span>
      <div className="turn">
        <IconButton icon={ChevronLeft} label={page ? "이전 쪽" : "이전 장"} disabled={!page && index === 0} onClick={() => turn(-1)}/>
        <span>{index + 1} / {book.chapters.length}장</span>
        <IconButton icon={ChevronRight} label={page < last ? "다음 쪽" : "다음 장"} disabled={page === last && index === book.chapters.length - 1} onClick={() => turn(1)}/>
      </div>
      <button className="continue" onClick={write}><PenLine />여기서 이어 쓰기</button>
    </footer>
    {pick && <div className="selection" role="toolbar" aria-label="선택한 문장" style={{ left: pick.x, top: pick.y }} onMouseDown={e => e.preventDefault()}>
      <IconButton label="형광펜" icon={Highlighter} onClick={() => { annotate(pick.selection, ""); }}/>
      <button onClick={() => { setDraft({ range: pick.selection, quote: selectedText(book, pick.selection, false) }); setPick(undefined); }}><MessageSquarePlus />여백 메모</button>
      <button onClick={() => { void studio.share(pick.selection); setPick(undefined); }}><Send />GOAT 채팅으로 보내기</button>
    </div>}
    {draft && <Sheet title="여백 메모" close={() => setDraft(undefined)}>
      <blockquote>{draft.quote}</blockquote>
      <form onSubmit={e => {
        e.preventDefault();
        const body = String(new FormData(e.currentTarget).get("body")).trim();
        if (body) annotate(draft.range, body, draft.quote);
      }}><label>메모 내용<textarea required name="body" /></label><button className="primary">메모 저장</button></form>
    </Sheet>}
  </main>;
}
