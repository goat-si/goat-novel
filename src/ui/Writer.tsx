import { useEffect, useRef, useState } from "react";
import { ChevronDown, ListPlus, Merge, Plus, Redo2, Scissors, Undo2 } from "lucide-react";
import { chapterText, makeChapter, STAGES } from "../core/model.ts";
import { change, countKoreanCharacters, mergeChapters, replaceChapterText, splitChapter } from "../core/writer.ts";
import { IconButton, Sheet, type StudioProps } from "./Common.tsx";

export function Writer({ studio, book, index, jump, active }: StudioProps & { jump(i: number): void; active: boolean }) {
  const chapter = book.chapters[index]!;
  const [selected, select] = useState(chapter.scenes.length - 1);
  const sceneIndex = Math.min(selected, chapter.scenes.length - 1);
  const scene = chapter.scenes[sceneIndex]!;
  const ref = useRef<HTMLTextAreaElement>(null);
  const [dialog, setDialog] = useState<"structure" | "scene">();
  const [cut, setCut] = useState(1);
  const text = chapterText(chapter);
  const count = countKoreanCharacters(text);
  const pulse = studio.snapshot().pulse;
  const first = useRef(true);
  const locked = studio.snapshot().locked;
  useEffect(() => {
    const area = ref.current!;
    if (!active && !first.current) return;
    first.current = false;
    if (active) select(chapter.scenes.length - 1);
    if (document.querySelector("dialog[open],.bible")) return;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
    area.scrollTop = area.scrollHeight;
  }, [active, pulse?.at, chapter.scenes.length]);
  const close = () => setDialog(undefined);
  const history = studio.history;
  function chooseScene(i: number) {
    select(i);
    const start = chapter.scenes[i]!.start;
    const offset = start ? chapter.paragraphs.slice(0, start).join("\n\n").length + 2 : 0;
    ref.current?.focus();
    ref.current?.setSelectionRange(offset, offset);
  }
  return <main className="writer">
    <div className="worktools">
      <button onClick={() => setDialog("scene")}>장면 {sceneIndex + 1}<ChevronDown /></button>
      <div className="tools">
        <IconButton icon={ListPlus} label="장 관리" onClick={() => {
          const pos = ref.current?.selectionStart ?? 0;
          setCut(Math.min(chapter.paragraphs.length - 1, Math.max(1, text.slice(0,pos).split("\n\n").length - 1)));
          setDialog("structure");
        }} />
        <IconButton icon={Undo2} label="실행 취소" disabled={locked || !history.canUndo} onClick={() => studio.move("undo")} />
        <IconButton icon={Redo2} label="다시 실행" disabled={locked || !history.canRedo} onClick={() => studio.move("redo")} />
      </div>
    </div>
    {active && <div className="agent-label" role="status">GOAT가 원고를 편집했어요</div>}
    <nav className="stages" aria-label="장면 단계">{STAGES.map(stage =>
      <button key={stage} aria-pressed={stage === scene.stage} onClick={() => studio.edit(change(book, draft => {
        const target = draft.chapters[index]!.scenes[sceneIndex]!;
        target.stage = stage;
        target.updatedAt = Date.now();
      }))}>{stage}</button>)}</nav>
    <div className="editor" data-agent-edit={active}>
      <input className="chapter-title" aria-label="장 제목" placeholder="장 제목" value={chapter.title} disabled={locked}
        onChange={e => studio.edit(change(book, b => { b.chapters[index]!.title = e.target.value; }), "title-" + index)}/>
      {scene.stage === "설계" && <input readOnly={locked} className="beat" aria-label="장면 설계" placeholder="이 장면에서 벌어질 일"
        value={scene.beat ?? ""} onChange={e => studio.edit(change(book, b => {
          b.chapters[index]!.scenes[sceneIndex]!.beat = e.target.value;
        }), "beat-" + scene.id)} />}
      <textarea aria-label="원고 본문" placeholder="첫 문장을 써 보세요." ref={ref} value={text} readOnly={locked}
        onChange={e => studio.edit(replaceChapterText(book, index, e.target.value), "manuscript-" + chapter.id)} />
    </div>
    <footer className="counts"><span>공백 포함 {count.withSpaces.toLocaleString()}자</span><span>공백 제외 {count.withoutSpaces.toLocaleString()}자</span><span>원고지 {count.manuscriptPages}매</span></footer>
    {dialog === "scene" && <Sheet title="장면" close={close}>
      {chapter.scenes.map((s,i) => <button key={s.id} className="line" aria-pressed={i === sceneIndex} onClick={() => {
        chooseScene(i); close();
      }}>{i+1}. {s.title} <small>{s.stage}</small></button>)}
      <form onSubmit={e => {
        e.preventDefault();
        const title = String(new FormData(e.currentTarget).get("scene")).trim();
        if (!title) return;
        if (!studio.edit(change(book, b => {
          const current = b.chapters[index]!;
          current.scenes.push({ id: crypto.randomUUID(), start: current.paragraphs.length, title, stage: "설계", updatedAt: Date.now() });
          current.paragraphs.push("");
        }))) return;
        select(chapter.scenes.length); close();
      }}>
        <label>새 장면<input name="scene" required /></label><button className="primary">장면 추가</button>
      </form>
    </Sheet>}
    {dialog === "structure" && <Sheet title="장 관리" close={close}>
      <button className="line" onClick={() => {
        if (!studio.edit(change(book, b => { b.chapters.push(makeChapter("", "", b.chapters.length)); }))) return;
        jump(book.chapters.length); close();
      }}><Plus />마지막에 새 장 추가</button>
      {chapter.paragraphs.length > 1 && <label>새 장의 첫 문단<select value={cut} onChange={e => setCut(Number(e.target.value))}>
        {chapter.paragraphs.slice(1).map((p, i) => <option key={i} value={i+1}>{i+2}. {p.slice(0, 28)}</option>)}</select></label>}
      <button className="line" disabled={chapter.paragraphs.length < 2} onClick={() => {
        if (studio.edit(splitChapter(book, index, cut))) { jump(index + 1); close(); }
      }}><Scissors />장 나누기</button>
      <button className="line" disabled={index === book.chapters.length - 1} onClick={() => {
        if (studio.edit(mergeChapters(book, index))) close();
      }}><Merge />다음 장과 합치기</button>
    </Sheet>}
  </main>;
}
