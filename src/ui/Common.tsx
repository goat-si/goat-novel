import { useEffect, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";
import type { Studio } from "../studio.ts";
import type { Book } from "../core/model.ts";

export interface StudioProps { studio: Studio; book: Book; index: number }
export interface Settings { theme?: "paper" | "sepia" | "ink"; face: "serif" | "sans"; size: number; line: number; measure: number; spread: boolean }
export const defaults: Settings = { face: "serif", size: 18, line: 1.88, measure: 620, spread: true };

export function IconButton({ icon: Icon, label, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return <button type="button" className="icon" aria-label={label} title={label} {...props}><Icon aria-hidden="true" /></button>;
}

export function Sheet({ title, children, close, side = false }: { title: string; children: ReactNode; close(): void; side?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className={side ? "drawer" : ""} ref={dialog} aria-label={title}
    onCancel={close} onClick={event => { if (event.target === dialog.current) close(); }}>
    <div className="sheet">
      <header><h2>{title}</h2><IconButton label="닫기" icon={X} onClick={close} /></header>
      {children}
    </div>
  </dialog>;
}

const night = window.matchMedia("(prefers-color-scheme: dark)");
const onNight = (changed: () => void) => {
  night.addEventListener("change", changed);
  return () => night.removeEventListener("change", changed);
};

export function Typography({ prefs, set }: { prefs: Settings; set(patch: Partial<Settings>): void }) {
  const isNight = useSyncExternalStore(onNight, () => night.matches);
  const current = prefs.theme ?? (isNight ? "ink" : "paper");
  return <div className="types">
    <div className="choice">{(["paper", "sepia", "ink"] as const).map((theme, i) =>
      <button key={theme} data-theme={theme} aria-pressed={theme === current} onClick={() => set({ theme })}>
        <span>가</span>{["종이", "세피아", "잉크"][i]}
      </button>)}</div>
    <div className="segments">{(["serif", "sans"] as const).map(face =>
      <button key={face} aria-pressed={prefs.face === face} onClick={() => set({ face })}>{face === "serif" ? "명조" : "고딕"}</button>)}</div>
    {([["size", "글자 크기", 15, 26, 1], ["line", "줄 간격", 1.5, 2.4, 0.01], ["measure", "본문 너비", 340, 760, 20]] as const)
      .map(([key, label, min, max, step]) => <label className="slider" key={key}>{label}
        <input aria-label={label} type="range" min={min} max={max} step={step} value={prefs[key]}
          onChange={e => set({ [key]: Number(e.target.value) })} /><output>{prefs[key]}</output></label>)}
  </div>;
}

export function Cover({ title }: { title: string }) {
  return <div aria-hidden="true" className="cover"><span>{title}</span><svg viewBox="0 0 80 70">
    <circle cx="53" cy="22" r="11" fill="#ffce9d" />
    {Array.from({ length: 19 }, (_, i) => <path key={i} fill="none" stroke={i % 3 ? "#b8d1c7" : "#f2e1bb"} strokeWidth=".8"
      d={`M-3 ${25 + i * 2.7} Q17 ${10 + i * 3} 42 ${31 + i * 2.2} T87 ${32 + i * 1.25}`} />)}
  </svg></div>;
}

export function Coast() {
  return <svg className="coast" viewBox="0 0 250 90" fill="none" aria-hidden="true">
    <circle cx="113" cy="44" r="28" fill="#edac76" />
    <g stroke="currentColor" strokeLinecap="round">
      <path d="M33 56h185M63 53h37m14 0h10m-55 7h34m61-1h42m-168 5h24m54 1h39M80 71h45m7 5h18m12-4h33M56 68h18m18 11h21" opacity=".6"/>
      <path d="M52 27q5-2 10 3 3-6 10-6m-4-8q4-1 8 3 2-5 7-5m-3 24q3 0 5 2 2-4 6-4" strokeWidth="1.5" />
      <path d="M145 54l16-5 4-2 13-2 12 4 8-1 10 5 7 1 4 2h-80z" fill="currentColor"/>
      <path d="M166 50l3-27h7l3 25m-13-25v-3h13v3zm3-3v-5h7v5m-9-5 5-4 6 4zm5-4V8m-1 41v-4h2v4"/>
      <path d="M169 28h7v3h-7zm-1 9h9v3h-9z" fill="currentColor" />
      <path d="M46 59q18-3 30 1t35 0m9 3h10m19 5q24-3 34 0m-71 16h18M41 50h-9m-5 6H11m213 0h13" opacity=".8" />
    </g>
  </svg>;
}
