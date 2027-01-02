import { test as base, expect, type Page } from "@playwright/test";

declare global {
  interface Window {
    probe: {
      chips: { summary: string }[];
      rows: { id: string; title: string; subtitle: string }[];
      relay(name: string, args: unknown): Promise<unknown>;
      conflict: boolean;
      durableText: string;
    };
  }
}

const test = base.extend<{ clean: void }>({
  clean: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("request", r => { if (r.resourceType() !== "document") errors.push(r.url()); });
    await use();
    expect(errors).toEqual([]);
  }, { auto: true }],
});

async function embedded(page: Page) {
  await page.addInitScript(() => {
    const db = new Map<string, { value: string; rev: number }>();
    const handlers = new Map<string, (args: unknown) => unknown>();
    const events = new Set<(event: { key: string; rev: number; op: "set"; source: string }) => void>();
    const probe: Window["probe"] = { chips: [], rows: [], conflict: false, durableText: "", async relay(name, args) { return handlers.get(name)!(args); } };
    window.probe = probe;
    window.goat = {
      tools: { handle(name, fn) { handlers.set(name, fn); return () => handlers.delete(name); } },
      sidebar: { setItems(rows) { probe.rows = JSON.parse(JSON.stringify(rows)); } },
      composer: { async attachChip(chip) { probe.chips.push({ ...chip, summary: chip.summary ?? "" }); } },
      storage: {
        async get(key) { return db.get(key)?.value ?? null; },
        async getWithRev(key) { return db.get(key) ?? null; },
        async keys(prefix = "") { return [...db.keys()].filter(k => k.startsWith(prefix)); },
        async delete(key) { return db.delete(key); },
        onChange(cb) { events.add(cb); return () => events.delete(cb); },
        async set(key, value, opts) {
          const old = db.get(key);
          if (opts?.expectedRev !== (old?.rev ?? 0)) throw new Error("unexpected revision");
          const rev = (old?.rev ?? 0) + 1;
          if (probe.conflict && old) {
            probe.conflict = false;
            db.set(key, { value: old.value, rev });
            if (opts.keepConflict) db.set("conflict/" + key + "/123", { value, rev: 1 });
            throw Object.assign(new Error("conflict"), { status: 409 });
          }
          db.set(key, { value, rev });
          probe.durableText = value;
          for (const cb of events) cb({ key, rev, op: "set", source: "host" });
          return { rev };
        },
      },
    };
  });
  await page.goto("/");
  await expect(page.locator(".paper")).toBeVisible();
}
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const call = (page: Page, name: string, args: object = {}) =>
  page.evaluate(({ name, args }) => window.__GOAT_APP_MCP__!.call(name, args), { name, args });
async function select(page: Page, paragraph: number) {
  await page.locator('[data-paragraph="' + paragraph + '"]').evaluate(el => {
    const selection = getSelection()!;
    selection.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.addRange(range);
  });
  await expect(page.getByRole("toolbar")).toBeVisible();
}
async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
  await page.screenshot({ path: "test-results/novel-" + test.info().project.name + "-" + name + ".png", animations: "disabled" });
}

test("reads on paper, sepia and ink, lays out real columns, takes notes and returns to the manuscript", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.locator(".running")).toContainText("두 번째 문");
  await capture(page, "paper");
  const desktop = info.project.name === "desktop";
  if (desktop) {
    await expect(page.locator(".columns")).toHaveCSS("column-count", "2");
    const right = await page.locator('[data-paragraph="7"]').boundingBox();
    const left = await page.locator('[data-paragraph="0"]').boundingBox();
    expect(right!.x).toBeGreaterThan(left!.x + 200);
    await btn(page, "한 쪽 보기").click();
    await expect(page.locator(".columns")).toHaveCSS("column-count", "1");
    await btn(page, "두 쪽 보기").click();
  } else {
    await btn(page, "목차").click();
    await expect(page.getByRole("dialog").locator(".toc button")).toHaveCount(3);
    await btn(page, "닫기").click();
  }
  await btn(page,"책갈피 추가").click();
  await expect(btn(page, "책갈피 해제")).toBeVisible();
  await select(page, 0);
  await page.getByRole("toolbar").getByText("여백 메모").click();
  await page.getByLabel("메모 내용").fill("다시 읽을 첫 문장");
  await btn(page,"메모 저장").click();
  await expect(page.locator('[data-paragraph="0"] mark')).toHaveCount(1);
  // Until a style is picked, an open page goes with the light or dark mode around it. The open dialog shows that it is the same page.
  const background = (color: string) => expect(page.locator(".app")).toHaveCSS("background-color", color);
  await btn(page,"읽기 설정").click();
  const paper = page.getByRole("button", { name: /종이/ }), ink = page.getByRole("button", { name: /잉크/ });
  await expect(paper).toHaveAttribute("aria-pressed", "true");
  await background("rgb(239, 240, 240)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(ink).toHaveAttribute("aria-pressed", "true");
  await background("rgb(16, 20, 21)");
  await expect(page.locator(".continue")).toHaveCSS("background-color", "rgb(65, 105, 93)");
  // Under the pointer a style still shows its own colors.
  await paper.hover();
  await expect(paper).toHaveCSS("border-top-color", "rgb(35, 89, 78)");
  await expect(paper).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await btn(page,"닫기").click();
  for (const [name,theme] of [["세피아","sepia"],["잉크","ink"],["종이","paper"]] as const) {
    await btn(page,"읽기 설정").click();
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await btn(page,"고딕").click();
    await expect(page.locator(".app")).toHaveAttribute("data-face","sans");
    await btn(page,"닫기").click();
    await expect(page.locator(".app")).toHaveAttribute("data-theme",theme);
    if (theme !== "paper") await capture(page,theme);
  }
  await background("rgb(239, 240, 240)");
  await btn(page,"여기서 이어 쓰기").click();
  await capture(page,"writer");
  const editor = page.getByRole("textbox", { name: "원고 본문" });
  const original = await editor.inputValue();
  await editor.fill("가 나\n\n다");
  await expect(page.getByText("공백 포함 6자")).toBeVisible();
  await expect(page.getByText("공백 제외 3자")).toBeVisible();
  await btn(page,"실행 취소").click();
  await expect(editor).toHaveValue(original);
  await btn(page,"다시 실행").click();
  await expect(editor).toHaveValue("가 나\n\n다");
  for (const stage of ["설계","쓰기","다듬기","검사","기록"]) {
    const item = page.locator(".stages").getByText(stage, { exact:true });
    await item.click();
    await expect(item).toHaveAttribute("aria-pressed","true");
  }
  await btn(page,"설정집").click();
  await btn(page,"지식").click();
  await expect(page.getByRole("table")).toContainText("모래의 출처");
  await capture(page,"bible");
  await btn(page,"설정집 닫기").click();
  if (desktop) {
    await btn(page,"읽기").click();
    await btn(page,"설정집").click();
    await btn(page,"설정집을 닫고 두 쪽 보기").click();
    await expect(page.locator(".columns")).toHaveCSS("column-count","2");
  }
});

test("GOAT tool relay, cursor-bounded excerpts, live agent pulse, stale write rejection and recovery", async ({ page }) => {
  await embedded(page);
  expect(await page.evaluate(() => window.probe.rows)).toMatchObject([{ title:"창문에 남은 파도", subtitle:"두 번째 문" }]);
  const result = await page.evaluate(async () => {
    try { return await window.probe.relay("read_chapter", { chapterIndex: 2 }); }
    catch (e) { return (e as {code:string}).code; }
  });
  expect(result).toBe("spoiler_blocked");
  const read = await call(page, "app.goat_novel.read_chapter", { chapterIndex: 1 }) as { text: string; rev: number };
  const allowed = "이 마을에서 가장 가까운 바다는 기차로 세 시간 거리였다.".slice(0,15);
  expect(read.text.endsWith(allowed)).toBe(true);
  expect(await call(page,"search_book",{query:"세 시간"})).toMatchObject({ matches: [] });
  await select(page,5);
  await btn(page, "GOAT 채팅으로 보내기").click();
  expect(await page.evaluate(() => window.probe.chips)).toMatchObject([{ summary:allowed.trim() }]);
  expect(JSON.stringify(await page.evaluate(() => window.probe.chips))).not.toContain("세 시간");
  await btn(page,"쓰기").click();
  const area = page.getByLabel("원고 본문");
  const original = await area.inputValue();
  const saved = await page.evaluate(async (rev) => window.probe.relay("append_scene", {
    chapterIndex: 1, text: "바람이 밀려왔다.", stage: "쓰기", beat: "새벽", expectedRev: rev,
  }), read.rev) as { rev: number };
  await expect(page.locator(".editor")).toHaveAttribute("data-agent-edit","true");
  await expect(area).toHaveValue(original + "\n\n바람이 밀려왔다.");
  await capture(page,"pulse");
  const alert = await page.locator(".agent-label").boundingBox();
  const tools = await page.locator(".worktools").boundingBox();
  expect(alert!.y).toBeGreaterThanOrEqual(tools!.y + tools!.height - 2);
  await expect(call(page,"write_chapter",{chapterIndex:1,expectedRev:read.rev,text:"실패해야 함"})).rejects.toThrow();
  expect(saved.rev).toBeGreaterThan(read.rev);
  await btn(page,"실행 취소").click();
  await expect(area).toHaveValue(original);
  await btn(page,"다시 실행").click();
  await expect(area).toHaveValue(/바람이 밀려왔다\.$/);
  const redone = await call(page,"list_books") as { rev: number };
  await expect.poll(() => page.evaluate(() => JSON.parse(window.probe.durableText).revision)).toBe(redone.rev);
  await page.evaluate(() => { window.probe.conflict = true; });
  await area.fill("겹친 원고");
  await expect(area).toHaveValue(original + "\n\n바람이 밀려왔다.");
  await page.getByText("충돌 사본 1개").click();
  await page.getByText("사본 1 복원").click();
  await expect(area).toHaveValue("겹친 원고");
});

test("imports TXT through a picker, switches books and imports Markdown by drop", async ({ page }) => {
  await page.goto("/");
  await btn(page, "서재").click();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("dialog").getByText("가져오기").click();
  await (await picker).setFiles({ name: "별의 이름.txt", mimeType: "text/plain", buffer: Buffer.from("제1화\n\n어느 여름의 기록.\n\n제2화\n\n겨울") });
  await expect(page.locator(".running")).toContainText("별의 이름");
  await expect(page.locator(".columns")).toContainText("어느 여름의 기록.");
  await page.locator(".app").evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["# 은하수\n\n밤길"], "밤.md"));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles:true, cancelable:true }));
  });
  await expect(page.locator("h1")).toHaveText("은하수");
  await btn(page,"서재").click();
  await page.getByRole("dialog").getByText("별의 이름").click();
  await expect(page.locator("h1")).toHaveText("제1화");
  const peer = await page.context().newPage();
  await peer.goto("/");
  await expect(peer.locator("h1")).toHaveText("제1화");
  await btn(page,"쓰기").click();
  await page.getByLabel("원고 본문").fill("두 창에 같은 문장");
  await expect(peer.locator(".columns")).toContainText("두 창에 같은 문장");
  await peer.close();
});

test("reflows a long single paragraph and restores its precise page", async ({page}) => {
  await page.goto("/");
  const long = Array.from({length: 170}, (_,i) => String(i) + " 바닷가의 책방.").join(" ");
  await page.locator('input[type=file]').setInputFiles({name:"긴글.txt",mimeType:"text/plain",buffer:Buffer.from("제1화\n\n"+long)});
  await expect(page.locator(".running")).toContainText("긴글");
  const track = page.locator(".columns");
  const next = btn(page, "다음 쪽");
  await next.click();
  await expect.poll(() => track.evaluate(n => n.scrollLeft)).toBeGreaterThan(50);
  const pos = async () => (await call(page,"read_chapter",{ chapterIndex: 0 }) as {readingCursor:{charOffset:number}}).readingCursor.charOffset;
  await expect.poll(pos).toBeGreaterThan(0);
  const offset = await pos();
  await expect(page.locator(".app")).toHaveAttribute("data-pending","false");
  await page.reload();
  await expect(page.locator(".running")).toContainText("긴글");
  await expect.poll(pos).toEqual(offset);
  await expect.poll(() => track.evaluate(n => n.scrollLeft)).toBeGreaterThan(50);
  await btn(page, "읽기 설정").click();
  await page.getByRole("slider", {name:"글자 크기"}).press("End");
  await page.getByRole("slider", {name:"줄 간격"}).press("End");
  await btn(page,"고딕").click();
  await btn(page,"닫기").click();
  await expect(track).toHaveCSS("font-size","26px");
  for (let i=0; i<40 && await next.count(); i++) await next.click();
  await expect(page.locator(".finish")).toBeInViewport({ratio:0.95});
  await page.locator(".finish").click();
  expect(await pos()).toBe(long.length);
  await btn(page, "이전 쪽").click();
  await expect.poll(pos).toBeLessThan(long.length);
});

test("keeps focus in an overlay Bible and highlights a multi-paragraph selection", async ({page}, info) => {
  await page.goto("/");
  await expect(page.locator(".paper")).toBeVisible();
  await btn(page,"설정집").click();
  if (info.project.name !== "desktop") {
    for (let i=0; i<20; ++i) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest(".bible, dialog"))).toBeTruthy();
    }
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".bible")).toHaveCount(0);
  if (await btn(page,"이전 쪽").count()) await btn(page,"이전 쪽").click();
  await expect(page.locator('[data-paragraph="0"]')).toBeInViewport();
  await page.locator(".columns").evaluate(node => {
    const p = node.querySelectorAll("p");
    const r = document.createRange();
    r.setStart(p[0]!.firstChild!,3);
    r.setEnd(p[1]!.firstChild!,5);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });
  await expect(page.getByRole("toolbar")).toBeVisible();
  await capture(page,"selection");
  await btn(page,"형광펜").click();
  await expect(page.locator('[data-paragraph="0"] mark')).toHaveText("작은 서점에는 문이 하나 더 있었다.");
  await expect(page.locator('[data-paragraph="1"] mark')).toHaveText("하린이 그");
});

test("a future agent edit does not move the reader, and an active replacement is one undo", async ({page}) => {
  await embedded(page);
  const before = await call(page,"read_chapter",{chapterIndex:1});
  const next = await call(page,"append_scene",{chapterIndex:2,text:"스포일러 문장"}) as {rev:number};
  await expect(page.locator(".running")).toContainText("두 번째 문");
  await expect(page.locator(".columns")).not.toContainText("스포일러 문장");
  expect(await call(page,"read_chapter",{chapterIndex:1})).toEqual({...before as object,rev:next.rev});
  await btn(page,"쓰기").click();
  await call(page,"write_chapter",{chapterIndex:1,text:"서점에서",expectedRev:next.rev});
  await expect(page.locator(".editor")).toHaveAttribute("data-agent-edit","true");
  await expect(page.getByLabel("원고 본문")).toHaveValue("서점에서");
  await btn(page,"실행 취소").click();
  await expect(page.getByLabel("원고 본문")).toHaveValue(/^역 앞 작은 서점/);
});

test("Bible edits compare the actual entry, and unrelated writes preserve the note selection", async ({page}) => {
  await embedded(page);
  await btn(page,"설정집").click();
  await page.locator(".entry").first().click();
  await page.getByLabel("이름",{exact:true}).fill("하린의 새 이름");
  const state = await call(page,"read_bible",{section:"characters"}) as {rev:number; section:object[]};
  const entry = {...state.section[0], description:"다른 창에서 고친 설명"};
  await call(page,"upsert_bible_entry",{section:"characters",entry,expectedRev:state.rev});
  await btn(page,"저장").click();
  await expect(page.getByLabel("이름",{exact:true})).toHaveValue("하린의 새 이름");
  await expect(page.getByRole("status")).toContainText("항목");
  expect(await call(page,"read_bible",{section:"characters"})).toMatchObject({section:expect.arrayContaining([entry])});
  await page.getByText("목록으로").click();
  await page.locator(".entry").first().click();
  await page.getByLabel("이름",{exact:true}).fill("다시 연 항목");
  await call(page,"append_scene",{chapterIndex:2,text:"새 문장"});
  await btn(page,"저장").click();
  await expect(page.locator(".entry").first()).toContainText("다시 연 항목");
  await expect(page.locator(".entry").first()).toContainText("다른 창에서 고친 설명");
  await btn(page,"설정집 닫기").click();
  if (await btn(page,"이전 쪽").count()) await btn(page,"이전 쪽").click();
  await select(page,0);
  await page.getByRole("toolbar").getByText("여백 메모").click();
  await page.getByLabel("메모 내용").fill("아직 편집 중");
  await call(page,"append_scene",{chapterIndex:2,text:"다른 장면"});
  await btn(page,"메모 저장").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(JSON.stringify(await call(page,"manage_notes",{action:"list",spoilerSafe:false}))).toContain("아직 편집 중");
});
