export type BookFormat = "txt" | "md" | "epub";
export type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "euc-kr" | "cp949";
export type SceneStage = "설계" | "쓰기" | "다듬기" | "검사" | "기록";

export interface ReadingCursor {
  chapterIndex: number;
  paragraphIndex: number;
  charOffset: number;
}

export interface Scene {
  id: string;
  title: string;
  stage: SceneStage;
  start: number;
  beat?: string;
  updatedAt: number;
}

export interface Chapter {
  id: string;
  title: string;
  paragraphs: string[];
  scenes: Scene[];
}

export interface BibleCharacter {
  id: string;
  name: string;
  aliases: string[];
  description: string;
  knowledge: Record<string, string>;
}

export interface BibleForeshadowing {
  id: string;
  title: string;
  plantedIn: string;
  resolvedIn?: string;
  status: "planted" | "resolved";
}

export interface BibleEntry { id: string; name: string; description: string; status?: string }

export interface StoryBible {
  characters: BibleCharacter[];
  foreshadowing: BibleForeshadowing[];
  items: BibleEntry[];
  locations: BibleEntry[];
  timeline: BibleEntry[];
}

export interface MarginNote {
  id: string;
  chapterIndex: number;
  paragraphIndex: number;
  quote: string;
  offset?: number;
  body: string;
  kind: "note" | "highlight";
  color: "amber" | "rose" | "blue";
  createdAt: number;
}

export interface Bookmark { paragraphIndex?: number; charOffset?: number; id: string; chapterIndex: number; label: string; createdAt: number }

export interface Book {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  encoding: Encoding;
  chapters: Chapter[];
  readingCursor: ReadingCursor;
  bible: StoryBible;
  notes: MarginNote[];
  bookmarks: Bookmark[];
  rev: number;
  updatedAt: number;
  agentEditAt?: number;
  agentChapterIndex?: number;
}

export interface ParsedText { text: string; encoding: Encoding; broken: number }

export const STAGES: readonly SceneStage[] = ["설계", "쓰기", "다듬기", "검사", "기록"];

export function cloneBook(book: Book): Book {
  return structuredClone(book);
}

export function chapterText(chapter: Chapter): string {
  return chapter.paragraphs.join("\n\n");
}

export function paragraphsFor(text: string): string[] {
  return text.replace(/\r\n?/gu, "\n").split("\n\n");
}

export function makeChapter(title: string, text: string, index: number): Chapter {
  const name = title.trim() || `제${index + 1}화`;
  return { id: crypto.randomUUID(), title: name, paragraphs: paragraphsFor(text),
    scenes: [{ id: crypto.randomUUID(), title: name, start: 0, stage: "설계", updatedAt: Date.now() }] };
}
