import { describe, expect, it } from "vitest";
import { decodeText, NotTextError } from "../../src/core/decode.ts";
import { parseBookBytes } from "../../src/core/import.ts";
import { detectChapterTitle, splitChapters } from "../../src/core/split.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);
const hex = (s: string) => Uint8Array.from(s.match(/../gu)!, value => Number.parseInt(value, 16));

describe("offline text import", () => {
  it("keeps the import contract and separates whitespace-delimited titles", async () => {
    expect(await parseBookBytes(utf8("\uFEFF제 1 화 첫눈\r\n하나\r\nChapter 2 New Day\r둘"), "별.TXT")).toEqual({
      title: "별", author: "", format: "txt", encoding: "utf-8", broken: 0,
      chapters: [{ title: "제1화 · 첫눈", text: "하나" }, { title: "제2화 · New Day", text: "둘" }],
    });
  });
  for (const order of ["le", "be"]) {
    for (const bom of [false, true]) {
      it(`detects UTF-16${order} with BOM=${bom}`, () => {
        for (const sample of ["Paper\r\nA", "안녕하세요", "제1화 새벽\n집에 간다.", "한글", "별 🌠"]) {
          const bytes = new Uint8Array((sample.length + Number(bom)) * 2);
          const view = new DataView(bytes.buffer);
          const text = (bom ? "\uFEFF" : "") + sample;
          for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), order === "le");
          expect(decodeText(bytes)).toEqual({ text: sample, encoding: "utf-16" + order, broken: 0 });
        }
      });
    }
  }
  it("distinguishes standard EUC-KR from CP949 extensions including the first and last", async () => {
    expect(decodeText(hex("c7d1b1db"))).toEqual({ encoding: "euc-kr", broken: 0, text: "한글" });
    expect(decodeText(hex("bec8b3e7c7cfbcbcbfe4")).text).toBe("안녕하세요");
    const bytes = hex("c7d12081418c6394eec65221");
    expect(decodeText(bytes)).toEqual({ encoding: "cp949", broken: 0, text: "한 갂똠뷁힣!" });
    expect(decodeText(bytes, "cp949").text).toBe("한 갂똠뷁힣!");
    expect((await parseBookBytes(hex("8141"), "solo.txt")).chapters[0]?.text).toBe("갂");
  });
  it("maps all 8,822 extension syllables in order without shifting ASCII trails", () => {
    const pairs: number[] = [];
    for (let lead = 0x81; lead <= 0xc6; lead++) {
      const last = lead === 0xc6 ? 0x52 : lead >= 0xa1 ? 0xa0 : 0xfe;
      for (let trail = 0x41; trail <= last; trail++) {
        if (trail <= 0x5a || (trail >= 0x61 && trail <= 0x7a) || trail >= 0x81) pairs.push(lead, trail);
      }
    }
    const result = decodeText(Uint8Array.from(pairs));
    expect(result.encoding).toBe("cp949");
    expect(result.text).toHaveLength(8822);
    expect([...result.text].every((c, i) => c >= "가" && c <= "힣" && (!i || c > result.text[i - 1]!))).toBe(true);
  });
  it("rejects empty and binary files, tracks replacement characters", async () => {
    for (const bytes of [utf8(""), utf8(" \n\t"), hex("000000000000"), utf8("%PDF-1.7"), hex("504b0304")]) {
      await expect(parseBookBytes(bytes, "text.txt")).rejects.toBeInstanceOf(NotTextError);
    }
    expect(decodeText(utf8("가�나"))).toEqual({ encoding: "utf-8", text: "가�나", broken: 1 });
  });
});

describe("heading boundaries", () => {
  it("keeps ordered Markdown lists inside the current chapter", async () => {
    const book = await parseBookBytes(utf8("# 순서\n1. 첫째\n2. 둘째"), "list.md");
    expect(book.chapters).toEqual([{ title: "순서", text: "첫째\n둘째" }]);
  });
  it("preserves prose, blank lines and mixed Korean/English episode names", () => {
    const parts = splitChapters("서문\n프롤로그 별\n가\n\n나\n제2장: 둘\n다\nEp. 3 – Day\n라\n외전 · 끝\n마");
    expect(parts.map(p => p.title)).toEqual(["제1화", "프롤로그 · 별", "제2화 · 둘", "제3화 · Day", "외전 · 끝"]);
    expect(parts.map(p => p.text)).toEqual(["서문", "가\n\n나", "다", "라", "마"]);
    for (const line of ["제3화가 끝났다.", "Chapter 3rd", "1.25 kg", "프롤로그처럼", "1화 " + "가".repeat(300)]) {
      expect(detectChapterTitle(line)).toBeNull();
    }
  });
  it("uses Markdown ATX and setext headings and ignores fenced headings", async () => {
    const md = ["# **비 오는 날** ##", "첫 [문장](https://example.org)", "~~~~txt", "# literal", "~~~", "Chapter 9", "~~~~", "", "맑은 날", "===", "다음", "### 끝", "안녕"];
    const book = await parseBookBytes(utf8(md.join("\r\n")), "원고.Markdown");
    expect(book.format).toBe("md");
    expect(book.chapters).toEqual([
      { title: "비 오는 날", text: "첫 문장\n# literal\n~~~\nChapter 9" },
      { title: "맑은 날", text: "다음" }, { title: "끝", text: "안녕" },
    ]);
  });
});
