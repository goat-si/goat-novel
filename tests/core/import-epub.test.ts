import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { parseBookBytes } from "../../src/core/import.ts";

const container = '<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>';
const opf = `<package xmlns:dc="http://purl.org/dc/elements/1.1/">
  <metadata>
    <dc:title>밤 &amp; 낮<script>badTitle</script> https://bad.example</dc:title>
    <dc:creator onclick="badAuthor()">작가<style>badStyle</style></dc:creator>
  </metadata>
  <manifest>
    <item href="a%20b.xhtml#part" media-type="application/xhtml+xml" id="a"/>
    <item id="b" href="./b.xhtml" media-type="application/xhtml+xml"/>
    <item id="c" href="c.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  </manifest>
  <spine><itemref idref="c"/><itemref idref="b"/><itemref idref="a"/></spine>
</package>`;
const page = `<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml">
<head><title>badHead</title><link rel="stylesheet" href="https://bad.example"/>
<template><html><body>badNestedBody</body></html></template></head>
<body onload="bad()"><h1>먼저 <em>봄</em></h1>
<p>첫&#x20;문단<br/>다음 <a href="javascript:bad()">링크</a></p>
<script type="text/javascript"><![CDATA[badScript()]]></script>
<x:script xmlns:x="urn:test">badScript</x:script><style>badCss</style>
<iframe src="https://bad.example">badFrame</iframe><svg><text>badSVG</text></svg>
<object>badObject</object><template>badTemplate</template><form>badForm</form>
<img src="https://bad.example" onerror="if (a > b) badImg()"/>
<p>https&#58;//bad.example/ javascript:bad() //bad.example www.bad.example</p>
<p>마지막&nbsp;문단</p></body></html>`;
function archive(extra: Record<string, string> = {}, level: 0 | 6 = 6) {
  const files = {
    mimetype: "application/epub+zip", "META-INF/container.xml": container,
    "OEBPS/book.opf": opf, "OEBPS/a b.xhtml": "<html><body><p>둘째</p><p>끝</p></body></html>",
    "OEBPS/b.xhtml": page, "OEBPS/c.xhtml": "<html><body>badNav</body></html>", ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([key, val]) => [key, strToU8(val)])), { level });
}
const read = (bytes: Uint8Array) => parseBookBytes(bytes, "test.EPUB");

describe("EPUB reading order and offline extraction", () => {
  it.each([0, 6] as const)("reads a ZIP at level %i without DOM or resource loading", async level => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      const book = await read(archive({}, level));
      expect(book).toEqual({
        title: "밤 & 낮", author: "작가", format: "epub", encoding: "utf-8", broken: 0,
        chapters: [
          { title: "먼저 봄", text: "첫 문단\n다음 링크\n\n마지막 문단" },
          { title: "제2화", text: "둘째\n\n끝" },
        ],
      });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("cleans encoded markup, handlers, CDATA and split URLs in all fields", async () => {
    const dirty = '남김 &lt;script&gt;bad()&lt;/script&gt; <![CDATA[<img onerror="bad()">]]> onclick="bad()" ht<b>tps</b>://bad.test';
    const book = await read(archive({
      "OEBPS/book.opf": opf.replace("작가", dirty),
      "OEBPS/b.xhtml": `<html><body><h2>${dirty}</h2><p>${dirty}</p></body></html>`,
    }));
    expect(book.author).toBe("남김");
    expect(book.chapters[0]).toEqual({ title: "남김", text: "남김" });
  });
  it.each<Record<string, string>>([
    { "META-INF/container.xml": '<container><rootfile full-path="../book.opf"/></container>' },
    { "OEBPS/book.opf": opf.replace("./b.xhtml", "../../OEBPS/b.xhtml") },
    { "OEBPS/book.opf": opf.replace("./b.xhtml", "%2F%2Fsite.test") },
    { "OEBPS/book.opf": opf.replace("./b.xhtml", "https://site.test") },
    { "OEBPS/book.opf": opf.replace('idref="b"', 'idref="missing"') },
    { "OEBPS/b.xhtml": "<html><body><script>oops</body></html>" },
    { "OEBPS/b.xhtml": '<!DOCTYPE html [<!ENTITY x SYSTEM "file:///x">]><html><body>&x;</body></html>' },
    { mimetype: "application/zip" },
  ])("rejects an invalid book %#", async extra => {
    await expect(read(archive(extra))).rejects.toThrow();
  });
});

describe("ZIP boundaries", () => {
  it.each(["../bad", "/abc", "a/../b", "C:/file", "a\\b", "a//b", "%2e%2e/b"])("rejects unsafe path %s", async path => {
    await expect(read(archive({ [path]: "ignored" }))).rejects.toThrow();
  });
  it("rejects a truncated directory, fake comment, local name mismatch, and bad stored CRC", async () => {
    const bytes = archive({}, 0);
    await expect(read(bytes.slice(0, -1))).rejects.toThrow();
    for (const index of [bytes.length - 2, 30, 38]) {
      const copy = bytes.slice();
      copy[index] = copy[index]! ^ 1;
      await expect(read(copy)).rejects.toThrow();
    }
  });
  it.each([true, false])("checks actual inflation against a forged prefix CRC, native=%s", async native => {
    const bytes = archive({ "asset.bin": "x".repeat(1024 * 1024) });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let pos = view.getUint32(bytes.length - 6, true);
    while (pos < bytes.length - 22) {
      const len = view.getUint16(pos + 28, true);
      if (new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + len)) === "asset.bin") {
        const local = view.getUint32(pos + 42, true);
        for (const offset of [local + 14, local + 22, pos + 16, pos + 24]) view.setUint32(offset, 0, true);
        break;
      }
      pos += 46 + len + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
    }
    expect(pos).toBeLessThan(bytes.length - 22);
    if (!native) vi.stubGlobal("DecompressionStream", undefined);
    try {
      expect((await read(archive())).chapters[0]?.title).toBe("먼저 봄");
      await expect(read(bytes)).rejects.toThrow(/oversized/iu);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
