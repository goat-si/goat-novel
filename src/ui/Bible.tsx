import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, Pencil, Plus, X } from "lucide-react";
import { IconButton, type StudioProps } from "./Common.tsx";
import { upsertBible, type Entry } from "../core/writer.ts";
import type { BibleCharacter, StoryBible } from "../core/model.ts";

const labels = { characters: "인물", knowledge: "지식", foreshadowing: "떡밥", items: "물건", locations: "장소", timeline: "연표" } as const;
type Section = keyof StoryBible;

function Knowledge({ people, edit }: { people: BibleCharacter[]; edit(person: BibleCharacter): void }) {
  const facts = [...new Set(people.flatMap(p => Object.keys(p.knowledge)))];
  return <>
    <h3>누가 뭘 아는지</h3>
    {facts.length ? <div className="matrix"><table>
      <thead><tr><th>인물</th>{facts.map(f => <th key={f}>{f}</th>)}</tr></thead>
      <tbody>{people.map(p => <tr key={p.id}>
        <th><button onClick={() => edit(p)}>{p.name}</button></th>
        {facts.map(f => <td key={f}>{Object.hasOwn(p.knowledge, f) ? p.knowledge[f] : "—"}</td>)}
      </tr>)}</tbody>
    </table></div> : <p>인물에 단서를 적으면 여기에 모여요.</p>}
    {people.map(p => <button className="line" key={p.id} onClick={() => edit(p)}><Pencil />{p.name}의 지식 편집</button>)}
  </>;
}

function EntryForm({ section, entry, save, cancel }: { section: Section; entry?: Entry; save(entry: Entry): void; cancel(): void }) {
  const [error, setError] = useState("");
  const clue = entry && "plantedIn" in entry ? entry : undefined;
  const person = entry && "knowledge" in entry ? entry : undefined;
  const item = entry && "description" in entry ? entry : undefined;
  const [status, setStatus] = useState(clue?.status ?? "planted");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    const id = entry?.id ?? crypto.randomUUID(), name = read("name"), description = read("description");
    if (!name) return setError("이름이나 제목을 입력해 주세요.");
    if (section === "characters") {
      const facts = read("knowledge").split("\n").filter(Boolean).map(row => {
        const i = row.indexOf("=");
        return i < 0 ? [] : [row.slice(0, i).trim(), row.slice(i + 1).trim()];
      });
      if (facts.some(([key, value]) => !key || !value) || new Set(facts.map(f => f[0])).size !== facts.length)
        return setError("단서마다 한 줄씩 ‘단서 = 아는 내용’으로 적어 주세요.");
      save({ id, name, description, aliases: read("aliases").split(",").map(v => v.trim()).filter(Boolean), knowledge: Object.fromEntries(facts) });
    } else if (section === "foreshadowing") {
      save({ id, title: name, status, plantedIn: read("planted"), resolvedIn: status === "resolved" ? read("resolved") : undefined });
    } else save({ id, name, description, status: read("status") });
  }
  return <form onSubmit={submit}>
    <button type="button" className="line" onClick={cancel}><ChevronLeft />목록으로</button>
    <label>{section === "foreshadowing" ? "단서" : "이름"}<input required name="name" defaultValue={item?.name ?? clue?.title} /></label>
    {section === "foreshadowing" ? <>
      <label>심은 장<input name="planted" required defaultValue={clue?.plantedIn} /></label>
      <label>상태<select value={status} onChange={e => setStatus(e.target.value as typeof status)}>
        <option value="planted">심음</option><option value="resolved">회수</option></select></label>
      {status === "resolved" && <label>회수한 장<input required name="resolved" defaultValue={clue?.resolvedIn} /></label>}
    </> : <>
      <label>설명<textarea name="description" defaultValue={item?.description} /></label>
      {section === "characters" ? <>
        <label>별칭<input name="aliases" defaultValue={person?.aliases.join(", ")} /></label>
        <label>아는 내용<textarea name="knowledge" placeholder="단서 = 아는 내용" defaultValue={
          Object.entries(person?.knowledge ?? {}).map(([k,v]) => k + " = " + v).join("\n")} /></label>
      </> : <label>상태<input name="status" defaultValue={item && "status" in item ? item.status : ""}/></label>}
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="primary" type="submit">저장</button>
  </form>;
}

export function Bible({ book, studio, close }: StudioProps & { close(): void }) {
  const [section, setSection] = useState<keyof typeof labels>("characters");
  const [form, setForm] = useState<{ entry?: Entry }>();
  const target = section === "knowledge" ? "characters" : section;
  const edit = (entry?: Entry) => setForm({ entry: structuredClone(entry) });
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = root.current!;
    const previous = document.activeElement;
    const media = window.matchMedia("(max-width: 1240px)");
    const siblings = Array.from(document.querySelectorAll<HTMLElement>(".top,.workspace > :not(.bible),.copies"));
    const update = () => {
      siblings.forEach(n => { n.inert = media.matches; });
      if (media.matches) node.querySelector("button")?.focus();
    };
    update();
    media.addEventListener("change",update);
    return () => {
      media.removeEventListener("change",update);
      siblings.forEach(n => { n.inert = false; });
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return <aside ref={root} aria-label="설정집" className="bible" onKeyDown={event => {
    if (event.key !== "Tab" || !matchMedia("(max-width: 1240px)").matches) return;
    const targets = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled,textarea:enabled,select:enabled");
    const first = targets[0], last = targets[targets.length-1];
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }}>
    <header><h2>설정집</h2><IconButton icon={X} label="설정집 닫기" onClick={close} /></header>
    <nav>{(Object.keys(labels) as (keyof typeof labels)[]).map(k =>
      <button key={k} aria-pressed={section === k} onClick={() => { setSection(k); setForm(undefined); }}>{labels[k]}</button>)}</nav>
    {form ? <EntryForm section={target} entry={form.entry} cancel={() => setForm(undefined)} save={entry => {
      const latest = book.bible[target].find(item => item.id === entry.id);
      if (JSON.stringify(latest) !== JSON.stringify(form.entry)) {
        return studio.notify("이 항목이 바뀌었어요. 입력한 내용을 복사한 뒤 목록에서 다시 열어 주세요.");
      }
      if (studio.edit(upsertBible(book, target, entry))) setForm(undefined);
    }}/> : <>
      {section === "knowledge" ? <Knowledge people={book.bible.characters} edit={edit} /> :
        book.bible[section].map(entry => <button key={entry.id} className="entry" onClick={() => edit(entry)}>
          <strong>{"name" in entry ? entry.name : entry.title}<Pencil /></strong>
          {"description" in entry ? <>{entry.description}
            {"aliases" in entry && entry.aliases.length > 0 && <small>{entry.aliases.join(", ")}</small>}
            {"status" in entry && entry.status && <small>{entry.status}</small>}
          </> : <small>{entry.plantedIn}에 심음{entry.status === "resolved" && " · " + (entry.resolvedIn || "") + " 회수"}</small>}
        </button>)}
      <button className="line" onClick={() => edit()}><Plus />{labels[target]} 추가</button>
    </>}
  </aside>;
}
