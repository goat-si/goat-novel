import { activeBook, createSeedLibrary, parseLibrary, replaceBook, type Library } from "./core/library.ts";
import { History, sidebarRows } from "./core/history.ts";
import { boundary, selectedText, type Excerpt } from "./core/reader.ts";
import type { Book } from "./core/model.ts";
import { openBridge } from "./mcp/bridge.ts";
import { ToolError, type NovelToolHost } from "./mcp/engine.ts";
import { BOOK_KEY, listConflictCopies, loadLibrary, saveLibrary, saveSpacing } from "./storage/document.ts";
import type { NovelStorage } from "./storage/types.ts";

interface View {
  library: Library;
  dirty: boolean;
  locked: boolean;
  error: string;
  copies: string[];
  notice: string;
  pulse?: { id: string; index: number; at: number };
}

export class Studio implements NovelToolHost {
  history = new History();
  private storage: NovelStorage;
  private storedRev = 0;
  // The live tool revision identifies a snapshot in this frame. Two editors
  // starting from the same KV revision can have different unsaved drafts.
  private frameRev = Number(crypto.getRandomValues(new BigUint64Array(1))[0]! >> 12n) + 1;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  /** When the oldest edit that is not stored was made. Steady typing must not put a save off for good. */
  private unsavedSince = 0;
  private savedAt = 0;
  private pulseTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private pending = Promise.resolve();
  private state: View = { library: createSeedLibrary(), dirty: false, locked: false, error: "", copies: [], notice: "" };
  private rows = "";

  constructor(storage: NovelStorage) { this.storage = storage; }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;
  getLibrary() { return this.state.library; }
  getRev() { return this.frameRev; }

  private publish(update: Partial<View>) {
    if (update.library && update.library !== this.state.library) this.frameRev++;
    this.state = { ...this.state, ...update };
    if (update.library && window.goat?.sidebar?.setItems) {
      const rows = sidebarRows(update.library);
      const json = JSON.stringify(rows);
      if (json !== this.rows) {
        try {
          window.goat.sidebar.setItems(rows);
          this.rows = json;
        } catch { this.notify("GOAT 사이드바를 갱신하지 못했어요."); }
      }
    }
    for (const fn of this.listeners) fn();
  }

  notify = (notice: string) => {
    clearTimeout(this.noticeTimer);
    this.publish({ notice });
    this.noticeTimer = setTimeout(() => this.publish({ notice: "" }), 3500);
  };

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const work = this.pending.then(fn);
    this.pending = work.then(() => {}, () => {});
    return work;
  }

  private async refresh() {
    const remote = await loadLibrary(this.storage);
    if (!remote) {
      if (this.storedRev !== 0) throw new Error("missing_library");
      return;
    }
    if (remote.rev <= this.storedRev || this.state.dirty) return;
    this.storedRev = remote.rev;
    this.history = new History();
    this.publish({ library: remote.library, error: "", pulse: undefined });
  }

  async start() {
    const stop = this.storage.onChange(event => {
      if (event.key === BOOK_KEY) {
        void this.enqueue(() => this.refresh()).catch(() => this.publish({ error: "다른 창의 변경을 읽지 못했어요." }));
      }
      if (event.key.startsWith("conflict/")) void this.fetchCopies();
    });
    try {
      await this.enqueue(async () => {
        await this.refresh();
        if (!this.storedRev) {
          try {
            this.storedRev = await saveLibrary(this.storage, this.state.library, 0);
          } catch (error) {
            if (!(error instanceof Error && error.message === "conflict")) throw error;
            await this.refresh();
            if (!this.storedRev) throw error;
          }
        }
        this.publish({ library: this.state.library });
      });
      await this.fetchCopies();
      const detach = openBridge(window, this);
      const unbind = window.goat?.sidebar?.onOpen?.(({ id }) => this.open(id));
      const warn = (e: BeforeUnloadEvent) => {
        if (this.state.dirty || this.state.locked) {
          this.flush();
          e.preventDefault();
          e.returnValue = true;
        }
      };
      window.addEventListener("beforeunload", warn);
      document.addEventListener("visibilitychange", this.flush);
      return () => {
        window.removeEventListener("beforeunload", warn);
        document.removeEventListener("visibilitychange", this.flush);
        clearTimeout(this.timer);
        clearTimeout(this.noticeTimer);
        clearTimeout(this.pulseTimer);
        stop();
        detach();
        unbind?.();
        this.storage.close();
      };
    } catch (error) { stop(); throw error; }
  }

  private async fetchCopies() {
    try { this.publish({ copies: await listConflictCopies(this.storage) }); }
    catch { this.publish({ error: "저장 충돌 사본을 읽지 못했어요." }); }
  }

  private async persist(library: Library) {
    try {
      this.storedRev = await saveLibrary(this.storage, library, this.storedRev);
    } catch (error) {
      if (error instanceof Error && error.message === "storage_cleanup_failed" && "committedRev" in error && typeof error.committedRev === "number") {
        this.storedRev = error.committedRev;
        this.notify("원고는 저장했어요. 이전 저장 조각은 다음에 다시 정리할게요.");
        return;
      }
      if (error instanceof Error && error.message === "conflict" && "conflictKey" in error && error.conflictKey) {
        if (this.state.library === library) this.publish({ dirty: false });
        await this.refresh();
        await this.fetchCopies();
        this.notify("다른 창의 변경과 겹쳐 사본을 보관했어요.");
        throw new ToolError("conflict", "A conflicting draft was saved separately.");
      }
      throw error;
    }
  }

  private async save() {
    const { library, dirty } = this.state;
    if (!dirty) return;
    this.unsavedSince = 0;
    this.savedAt = Date.now();
    await this.persist(library);
    if (library === this.state.library) this.publish({ dirty: false, error: "" });
  }

  flush = () => {
    clearTimeout(this.timer);
    void this.enqueue(async () => {
      await this.save();
      if (this.state.error && !this.state.dirty) {
        await this.refresh();
        this.publish({ error: "" });
        await this.fetchCopies();
      }
    }).catch(error => {
      if (error?.code !== "conflict") this.publish({ error: "저장 실패. 원고를 내보내거나 다시 시도해 주세요." });
    });
  };

  private local(next: Library, group?: string, record = true): boolean {
    if (this.state.locked) { this.notify("저장이 끝난 뒤 다시 시도해 주세요."); return false; }
    if (record) this.history.record(this.state.library, group);
    this.publish({ library: { ...next, revision: this.getRev() + 1 }, dirty: true, pulse: undefined });
    clearTimeout(this.timer);
    const now = Date.now();
    this.unsavedSince ||= now;
    const pause = group ? Math.min(480, this.unsavedSince + 2000 - now) : 0;
    this.timer = setTimeout(this.flush, Math.max(0, pause, this.savedAt + saveSpacing(this.storage) - now));
    return true;
  }

  edit = (book: Book, group?: string): boolean => {
    const current = activeBook(this.state.library);
    if (current.id !== book.id || current.rev + 1 !== book.rev) { this.notify("원고가 바뀌었어요. 다시 선택해 주세요."); return false; }
    return this.local(replaceBook(this.state.library, book), group, group !== "cursor");
  };

  add = (book: Book) => this.local({ version: 1, activeId: book.id, books: [book, ...this.state.library.books] });
  open = (id: string) => {
    const library = this.state.library;
    return library.activeId === id || (library.books.some(b => b.id === id) && this.local({ ...library, activeId: id }, undefined, false));
  };
  move = (direction: "undo" | "redo") => {
    if (this.state.locked) return;
    const next = this.history.move(this.state.library, direction);
    if (next) this.local(next, undefined, false);
  };

  async commit(next: Library, expectedRev: number) {
    if (this.state.locked || this.getRev() !== expectedRev) throw new ToolError("conflict", "Read the latest revision.");
    const library = parseLibrary({ ...next, revision: expectedRev + 1 });
    this.publish({ locked: true });
    try {
      return await this.enqueue(async () => {
        await this.save();
        if (this.getRev() !== expectedRev) throw new ToolError("conflict", "Read the latest revision.");
        await this.persist(library);
        this.history.record(this.state.library);
        const book = activeBook(library);
        const edited = book.agentEditAt && book.agentEditAt !== activeBook(this.state.library).agentEditAt;
        if (edited) {
          clearTimeout(this.noticeTimer);
          clearTimeout(this.pulseTimer);
          this.pulseTimer = setTimeout(() => this.publish({ pulse: undefined }), 2400);
        }
        this.publish({ library, error: "", dirty: false, notice: edited ? "" : this.state.notice, pulse: edited
          ? { id: book.id, index: book.agentChapterIndex ?? book.readingCursor.chapterIndex, at: Date.now() } : undefined });
        return { library, rev: this.getRev() };
      });
    } finally { this.publish({ locked: false }); }
  }

  restore = async (key: string) => {
    if (!this.state.copies.includes(key)) throw new Error("unknown_copy");
    const rev = this.getRev();
    const copy = await loadLibrary(this.storage, key);
    if (!copy) throw new Error("missing_copy");
    const books = copy.library.books.map(b => ({ ...b, rev: Math.max(b.rev,
      this.state.library.books.find(c => c.id === b.id)?.rev ?? 0) + 1 }));
    await this.commit({ ...copy.library, books }, rev);
    this.notify("사본을 복원했어요. 실행 취소로 돌아갈 수 있어요.");
  };

  share = async (selection: Excerpt) => {
    const book = activeBook(this.state.library);
    const summary = selectedText(book, selection, true);
    if (!summary) return this.notify("읽은 위치 안의 문장을 선택해 주세요.");
    if (!window.goat?.composer) return this.notify("GOAT에서 열면 채팅에 보낼 수 있어요.");
    try {
      await window.goat.composer.attachChip({
        appId: "goat-novel", kind: "excerpt", id: crypto.randomUUID(), label: book.title.slice(0, 100),
        summary: summary.slice(0, boundary(summary, Math.min(summary.length, 1000))), meta: { bookId: book.id, chapterIndex: selection.start.chapterIndex },
      });
      this.notify("읽은 범위 안의 문장을 GOAT 채팅에 첨부했어요.");
    } catch { this.notify("첨부하지 못했어요. GOAT 연결을 확인해 주세요."); }
  };
}
