import { expect, it, onTestFinished, vi } from "vitest";
import { Studio } from "../../src/studio.ts";
import { createMemoryCells, memoryStorage } from "../../src/storage/memory.ts";
import { createEngine } from "../../src/mcp/engine.ts";
import { activeBook } from "../../src/core/library.ts";
import { change, replaceChapterText } from "../../src/core/writer.ts";
import { loadLibrary } from "../../src/storage/document.ts";



async function setup() {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  const cells = createMemoryCells();
  const first = memoryStorage(cells);
  const a = new Studio(first);
  onTestFinished(await a.start());
  const b = new Studio(memoryStorage(cells));
  onTestFinished(await b.start());
  return { a, b, first };
}

it("never accepts an expectedRev from a displaced dirty draft after two clients diverge", async () => {
  const {a,b,first} = await setup();
  a.edit(replaceChapterText(activeBook(a.getLibrary()),1,"draft"),"typing");
  const stale = a.getRev();
  await createEngine(b).call("write_chapter",{chapterIndex:1,text:"winner",expectedRev:b.getRev()});
  a.flush();
  await vi.waitFor(() => expect(a.snapshot().copies.length).toBe(1));
  expect(activeBook(a.getLibrary()).chapters[1]!.paragraphs).toEqual(["winner"]);
  await expect(createEngine(a).call("write_chapter",{chapterIndex:1,text:"outdated",expectedRev:stale})).rejects.toMatchObject({code:"conflict"});
  expect(activeBook((await loadLibrary(first))!.library).chapters[1]!.paragraphs).toEqual(["winner"]);
  await a.restore(a.snapshot().copies[0]!);
  expect(activeBook(a.getLibrary()).chapters[1]!.paragraphs).toEqual(["draft"]);
  a.move("undo");
  expect(activeBook(a.getLibrary()).chapters[1]!.paragraphs).toEqual(["winner"]);
});

it("rejects form edits explicitly while the agent owns the write and accepts an edit after completion", async () => {
  const {a} = await setup();
  const pending = createEngine(a).call("append_scene",{chapterIndex:1,text:"다음 장면"});
  const edit = () => a.edit(change(activeBook(a.getLibrary()),b => { b.title = "new"; }));
  expect(edit()).toBe(false);
  expect(activeBook(a.getLibrary()).title).not.toBe("new");
  await pending;
  expect(edit()).toBe(true);
});

it("filters unread quotes, including those straddling the boundary, from default note reads and writes", async () => {
  const {a} = await setup();
  const engine = createEngine(a);
  const note = { chapterIndex:2,paragraphIndex:0,quote:"편지는",body:"미래" };
  const full = await engine.call("manage_notes",{action:"add",note,expectedRev:a.getRev(),spoilerSafe:false});
  expect(JSON.stringify(full)).toContain("미래");
  const read = await engine.call("manage_notes",{action:"list"});
  expect(JSON.stringify(read)).not.toContain("미래");
  const crossing = {chapterIndex:1,paragraphIndex:5,quote:"가장 가까운 바다는 기차로",body:"crossing"};
  await engine.call("manage_notes",{action:"add",note:crossing,expectedRev:a.getRev(),spoilerSafe:false});
  const result = await engine.call("manage_notes",{action:"remove",noteId:"boots",expectedRev:a.getRev()});
  expect(JSON.stringify(result)).not.toMatch(/미래|crossing/);
});

it.each([["a short", 40, 2_500, 40], ["a very long", 1_800_000, 5_000, 240]])("stores %s manuscript while somebody types without a pause, inside the host's writes", async (_what, size, limit, most) => {
  const noise = (length: number) => Array.from({ length: Math.ceil(length / 48) }, () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(36))))).join("").slice(0, length);
  const start = "x " + noise(size);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => { vi.useRealTimers(); });
  const { a, first } = await setup();
  const set = vi.spyOn(first, "set"), remove = vi.spyOn(first, "delete");
  let worst = 0, now = 0, stored = 0;
  const typed: number[] = [];
  const wait = async (ms: number) => { for (let i = 0; i < ms; i += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise(done => setImmediate(done)); now += 50; } };
  a.edit(replaceChapterText(activeBook(a.getLibrary()), 1, start));
  await wait(6000);
  set.mockClear(); remove.mockClear();
  for (let key = 0; key < 150; key++) {
    expect(a.edit(replaceChapterText(activeBook(a.getLibrary()), 1, start + "가".repeat(key + 1)), "typing")).toBe(true);
    typed.push(now);
    const saves = set.mock.calls.length;
    await wait(200);
    if (set.mock.calls.length > saves) stored = activeBook((await loadLibrary(first))!.library).chapters[1]!.paragraphs.join("").length - start.length;
    if (stored < typed.length) worst = Math.max(worst, now - typed[stored]!);
    expect(a.snapshot().error).toBe("");
  }
  expect(worst).toBeLessThanOrEqual(limit);
  expect(set.mock.calls.length + remove.mock.calls.length).toBeLessThanOrEqual(most);
  await wait(6000);
  expect(activeBook((await loadLibrary(first))!.library).chapters[1]!.paragraphs.join("")).toBe(start + "가".repeat(150));
}, 60_000);
