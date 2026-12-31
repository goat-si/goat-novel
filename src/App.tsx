import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { AlignLeft, BookOpen, Bookmark, ChevronDown, Download, FilePlus2, LibraryBig, List, MessageSquareText, NotebookPen, PanelLeft, PenLine, Plus, Type, Upload, X } from "lucide-react";
import { activeBook, newBook } from "./core/library.ts";
import { parseBookBytes } from "./core/import.ts";
import { change } from "./core/writer.ts";
import { downloadExport } from "./core/export.ts";
import type { Bookmark as Mark } from "./core/model.ts";
import type { Studio } from "./studio.ts";
import { Bible } from "./ui/Bible.tsx";
import { Cover, defaults, IconButton, Sheet, Typography, type Settings, type StudioProps } from "./ui/Common.tsx";
import { Notes } from "./ui/Notes.tsx";
import { Reader } from "./ui/Reader.tsx";
import { Writer } from "./ui/Writer.tsx";

type Panel = "서재" | "목차" | "여백 메모" | "설정집" | "읽기 설정" | "내보내기" | "충돌 사본" | "새 원고";
function Contents({ studio, book, index, jump, shelf }: StudioProps & { jump(i: number, mark?: Mark): void; shelf(): void }) {
  const pos = book.readingCursor;
  const lines = book.chapters[pos.chapterIndex]!.paragraphs;
  const fraction = (pos.paragraphIndex + pos.charOffset / (lines[pos.paragraphIndex]!.length || 1)) / lines.length;
  const percent = Math.round(100 * (pos.chapterIndex + fraction) / book.chapters.length);
  return <div className="contents">
    <button className="book-info" onClick={shelf} aria-label="서재 열기">
      <Cover title={book.title} /><div><strong>{book.title}</strong><small>{book.author || book.format.toUpperCase()}</small></div><ChevronDown />
    </button>
    <div className="progress"><span>읽은 분량</span><b>{percent}%</b></div>
    <progress value={percent} max="100" aria-label="읽은 분량"/>
    <h3>목차 <small>{book.chapters.length}</small></h3>
    <nav className="toc" aria-label="장 목록">{book.chapters.map((ch,i) =>
      <button key={ch.id} aria-current={i === index ? "page" : undefined} onClick={() => jump(i)}>
        <span>{String(i + 1).padStart(2, "0")}</span><span>{ch.title || "제목 없는 장"}</span>
      </button>)}</nav>
    {book.bookmarks.length > 0 && <><h3>책갈피 <small>{book.bookmarks.length}</small></h3>
      {book.bookmarks.map(mark => <div className="bookmark" key={mark.id}>
        <button onClick={() => jump(mark.chapterIndex, mark)}><Bookmark />{mark.label}</button>
        <IconButton label="책갈피 삭제" icon={X} onClick={() => studio.edit(change(book, b => {
          b.bookmarks = b.bookmarks.filter(m => m.id !== mark.id);
        }))}/>
      </div>)}</>}
  </div>;
}

export default function App({ studio }: { studio: Studio }) {
  const view = useSyncExternalStore(studio.subscribe, studio.snapshot);
  const book = activeBook(view.library);
  const [writing, write] = useState(false);
  const [index, setIndex] = useState(book.readingCursor.chapterIndex);
  const [prefs, setPrefs] = useState<Settings>(defaults);
  const [panel, show] = useState<Panel>();
  const [sidebar, toggleSidebar] = useState(true);
  const [notes, toggleNotes] = useState(true);
  const [width, setWidth] = useState(window.innerWidth);
  const [dragging, drag] = useState(false);
  const [loading, load] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const narrow = width < 1020;
  const spread = prefs.spread && !narrow && (panel !== "설정집" || width > 1460);
  const current = Math.min(index, book.chapters.length - 1);
  const props = { studio, book, index: current };
  const close = () => show(undefined);
  const active = view.pulse?.id === book.id && view.pulse.index === current;
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") close();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" &&
        (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) || e.target.closest(".editor"))) {
        e.preventDefault();
        studio.move(e.shiftKey ? "redo" : "undo");
      }
    };
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("resize", resize); window.removeEventListener("keydown", key); };
  }, [studio]);
  useEffect(() => { setIndex(book.readingCursor.chapterIndex); close(); }, [book.id]);
  function jump(i: number, mark?: Mark) {
    if (!book.chapters[i]) return;
    if ((!writing || mark) && !studio.edit(change(book, b => {
      b.readingCursor = { chapterIndex: i, paragraphIndex: mark?.paragraphIndex ?? 0, charOffset: mark?.charOffset ?? 0 };
    }), "cursor")) return;
    setIndex(i);
    close();
  }
  async function importBook(file?: File) {
    if (loading || !file) return;
    load(true);
    try {
      if (!/\.(txt|md|markdown|epub)$/i.test(file.name)) throw new Error("format");
      if (file.size > 160 * 1024 * 1024) throw new Error("size");
      const source = await parseBookBytes(new Uint8Array(await file.arrayBuffer()), file.name);
      if (!source.chapters.length || !source.title.trim()) throw new Error("empty");
      if (!studio.add(newBook(source))) return;
      write(false);
      close();
    } catch { studio.notify("파일을 열지 못했어요. TXT, Markdown 또는 잠금 없는 EPUB을 선택해 주세요."); }
    finally { load(false); }
  }
  const choose = () => input.current?.click();
  const contents = <Contents {...props} jump={jump} shelf={() => show("서재")} />;
  const css = { "--size": prefs.size + "px", "--leading": prefs.line, "--measure": prefs.measure + "px" } as CSSProperties;
  const hasNotes = writing && notes && !narrow;
  return <div className="app" data-pending={view.dirty || view.locked} data-theme={prefs.theme} data-face={prefs.face} style={css}
    onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); drag(true); } }}
    onDragLeave={e => { if (!e.relatedTarget) drag(false); }}
    onDrop={e => { e.preventDefault(); drag(false); void importBook(e.dataTransfer.files[0]); }}>
    <header className="top">
      <div className="tools">
        <IconButton icon={narrow ? List : PanelLeft} label="목차" onClick={() => narrow ? show("목차") : toggleSidebar(!sidebar)}/>
        <button className="brand" onClick={() => show("서재")} aria-label="서재">
          <svg viewBox="0 0 30 30" fill="none" aria-hidden="true"><path d="M2 5Q9 4 14 8v18Q9 22 2 23zM28 5Q21 4 16 8v18q5-4 12-3z" fill="currentColor"/><path d="M19 4v12l3-2 3 2V3z" fill="var(--pen)"/></svg>
          <b>한쪽</b><span>GOAT Novel</span>
        </button>
      </div>
      <nav className="segments" aria-label="작업 방식">
        <button aria-pressed={!writing} onClick={() => write(false)}><BookOpen />읽기</button>
        <button aria-pressed={writing} onClick={() => write(true)}><PenLine />쓰기</button>
      </nav>
      <div className="tools">
        {!narrow && !writing && <IconButton icon={spread ? AlignLeft : BookOpen}
          label={panel === "설정집" && !spread ? "설정집을 닫고 두 쪽 보기" : spread ? "한 쪽 보기" : "두 쪽 보기"}
          onClick={() => {
            if (panel === "설정집" && !spread) close();
            setPrefs({ ...prefs, spread: !spread });
          }}/>}
        <IconButton icon={Type} label="읽기 설정" onClick={() => show("읽기 설정")}/>
        <IconButton icon={MessageSquareText} label="여백 메모" onClick={() => writing && !narrow ? toggleNotes(!notes) : show("여백 메모")}/>
        <IconButton icon={NotebookPen} label="설정집" onClick={() => show(panel === "설정집" ? undefined : "설정집")}/>
        {!narrow && <IconButton icon={Download} label="내보내기" onClick={() => show("내보내기")}/>}
      </div>
    </header>
    <div className="workspace">
      {sidebar && !narrow && <aside className="left">{contents}
        <div className="shelf-actions"><button onClick={choose}><Upload />가져오기</button>
          <button onClick={() => show("새 원고")}><FilePlus2 />새 원고</button></div></aside>}
      {writing ? <Writer key={book.chapters[current]!.id} {...props} active={active} jump={setIndex}/> :
        <Reader prefs={prefs} key={book.chapters[current]!.id} {...props} spread={spread} jump={jump} active={active} write={() => write(true)}/>}
      {hasNotes && panel !== "설정집" && <Notes {...props} author={writing}/>}
      {panel === "설정집" && <Bible key={book.id} {...props} close={close}/>}
    </div>
    {panel && panel !== "설정집" && <Sheet title={panel} close={close} side={panel === "목차"}>
      {panel === "목차" && contents}
      {panel === "읽기 설정" && <Typography prefs={prefs} set={patch => setPrefs({ ...prefs, ...patch })} />}
      {panel === "여백 메모" && <Notes {...props} author={writing}/>}
      {panel === "새 원고" && <form onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const title = String(data.get("title")).trim();
        if (!title) return;
        if (!studio.add(newBook({ title, author: String(data.get("author")).trim(), encoding: "utf-8", format: "md", broken: 0,
          chapters: [{ title: "첫 장", text: "" }] }))) return;
        write(true); close();
      }}><label>작품 제목<input name="title" required /></label><label>작가 이름<input name="author" /></label>
        <button className="primary">쓰기 시작</button></form>}
      {panel === "서재" && <>{view.library.books.map(b => <button key={b.id} className="line" aria-pressed={b.id === book.id}
        onClick={() => { if (studio.open(b.id)) close(); }}><LibraryBig />{b.title}</button>)}</>}
      {(panel === "서재" || panel === "목차") && <>
        <button className="line" onClick={choose}><Upload />가져오기 <small>TXT · MD · EPUB</small></button>
        <button className="line" onClick={() => show("새 원고")}><Plus />새 원고</button>
        <button className="line" onClick={() => show("내보내기")}><Download />내보내기</button>
      </>}
      {panel === "내보내기" && (["txt","md"] as const).map(format => <button className="line" key={format}
        onClick={() => { downloadExport(book, format); close(); }}><Download />{format === "md" ? "Markdown" : "TXT 원고"}</button>)}
      {panel === "충돌 사본" && view.copies.map((key,i) => <button key={key} className="line" onClick={() => {
        void studio.restore(key).then(close).catch(() => { close(); studio.notify("복원하지 못했어요. 최신 원고를 확인해 주세요."); });
      }}>사본 {i+1} 복원 <small>{key.split("/").at(-1)?.slice(0,20)}</small></button>)}
    </Sheet>}
    <input type="file" hidden ref={input} accept=".txt,.md,.markdown,.epub" onChange={e => {
      void importBook(e.target.files?.[0]); e.target.value = "";
    }} />
    {(dragging || loading) && <div className="drop">{loading ? "원고를 읽는 중…" : "서재에 놓기"}</div>}
    {view.notice && <div className="toast" role="status">{view.notice}</div>}
    {view.error && <div className="error" role="alert">{view.error} <button onClick={studio.flush}>다시 시도</button></div>}
    {!!view.copies.length && <button className="copies" onClick={() => show("충돌 사본")}>충돌 사본 {view.copies.length}개</button>}
  </div>;
}
