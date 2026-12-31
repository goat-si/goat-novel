import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ReadingCursor } from "../core/model.ts";
import { boundary } from "../core/reader.ts";

function lowerBound(length: number, atOrAfter: (i: number) => boolean) {
  let low = 0, high = length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (atOrAfter(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

// Range offsets are local to each text node, including the children of marks.
// Always measure the character after the boundary, not a caret at a line wrap.
function characters(paragraph: HTMLElement, pageOf: (rect: DOMRect) => number) {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  const runs: { node: Text; start: number; end: number }[] = [];
  let length = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    runs.push({ node, start: length, end: length + node.length });
    length += node.length;
  }
  const range = document.createRange();
  function pageAt(offset: number) {
    if (!length) return pageOf(paragraph.getBoundingClientRect());
    const at = Math.min(offset, length - 1);
    const run = runs[lowerBound(runs.length, i => runs[i]!.end > at)]!;
    const text = run.node.data;
    const start = boundary(text, at - run.start);
    range.setStart(run.node, start);
    range.setEnd(run.node, start + (text.codePointAt(start)! > 0xffff ? 2 : 1));
    const rect = range.getClientRects()[0];
    if (rect) return pageOf(rect);
    range.collapse(true);
    return pageOf(range.getClientRects()[0] ?? paragraph.getBoundingClientRect());
  }
  return { length, pageAt };
}

function geometry(node: HTMLDivElement) {
  const style = getComputedStyle(node);
  const columns = Number(style.columnCount);
  const gap = parseFloat(style.columnGap);
  const box = node.getBoundingClientRect();
  const origin = box.left - node.scrollLeft;
  const finish = node.querySelector<HTMLElement>(".finish")!.getBoundingClientRect();
  // The button is centered in the last column. Its position avoids counting
  // horizontal ink overflow as another page or counting the blank column.
  const center = finish.left + finish.width / 2 - origin + gap / 2;
  const finalColumn = Math.floor(center * columns / (box.width + gap));
  const last = Math.floor(finalColumn / columns);
  const step = last ? center * columns / (finalColumn + 0.5) : box.width + gap;
  const pageOf = (rect: DOMRect) => Math.max(0, Math.floor((rect.left - origin + gap / 2) / step));
  return { step, last, pageOf, odd: columns === 2 && finalColumn > 0 && finalColumn % 2 === 0 };
}

function firstOnPage(node: HTMLDivElement, target: number, pageOf: (rect: DOMRect) => number) {
  if (target === 0) return { paragraph: 0, offset: 0 };
  const paragraphs = node.querySelectorAll<HTMLElement>("p[data-paragraph]");
  // Paragraph boxes fragment across columns. Narrow down to one paragraph
  // before probing characters so a turn near the end stays logarithmic.
  let i = lowerBound(paragraphs.length, index => {
    const fragments = paragraphs[index]!.getClientRects();
    const end = fragments[fragments.length - 1];
    return !!end && pageOf(end) >= target;
  });
  for (; i < paragraphs.length; i++) {
    const { length, pageAt } = characters(paragraphs[i]!, pageOf);
    const offset = lowerBound(length, at => pageAt(at) >= target);
    if (offset < length) {
      if (pageAt(offset) === target) return { paragraph: i, offset };
      return;
    }
  }
  // Only advance to the end if all text really precedes the finish page.
  for (let j = paragraphs.length - 1; j >= 0; j--) {
    const { length, pageAt } = characters(paragraphs[j]!, pageOf);
    if (!length) continue;
    if (pageAt(length - 1) < target) {
      const end = paragraphs[paragraphs.length - 1]!;
      return { paragraph: paragraphs.length - 1, offset: end.textContent.length };
    }
    return;
  }
}

export function usePagination(
  frame: RefObject<HTMLDivElement | null>,
  cursor: ReadingCursor,
  index: number,
  layout: unknown,
  go: (paragraph: number, offset: number) => void,
  jump: (index: number) => void,
) {
  const [page, setPage] = useState(0);
  const [last, setLast] = useState(0);
  const current = useRef(0);
  const { chapterIndex, paragraphIndex, charOffset } = cursor;

  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    // Without a blank column the browser clamps scrollLeft half a spread
    // early, repeating the preceding right-hand page on the left.
    const blank = document.createElement("div");
    blank.style.cssText = "break-before:column;height:1px;visibility:hidden";
    blank.setAttribute("aria-hidden", "true");

    function measure() {
      if (!node?.clientWidth) return;
      const { step, last, pageOf, odd } = geometry(node);
      const p = node.querySelector<HTMLElement>(`p[data-paragraph="${paragraphIndex}"]`);
      let restored = 0;
      if (chapterIndex === index && p && (paragraphIndex || charOffset)) {
        const { length, pageAt } = characters(p, pageOf);
        restored = charOffset === length && p.nextElementSibling?.matches(".finish")
          ? last : Math.min(last, pageAt(charOffset));
      }
      if (odd && !blank.parentNode) node.append(blank);
      if (!odd) blank.remove();
      current.current = restored;
      setPage(restored);
      setLast(last);
      node.scrollLeft = restored * step;
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      blank.remove();
    };
  }, [frame, chapterIndex, paragraphIndex, charOffset, index, layout]);

  function turn(by: number) {
    const node = frame.current;
    if (!node?.clientWidth || !by) return;
    const { step, last, pageOf } = geometry(node);
    const target = current.current + Math.sign(by);
    if (target < 0 || target > last) return jump(index + Math.sign(by));
    const point = firstOnPage(node, target, pageOf);
    current.current = target;
    setPage(target);
    node.scrollLeft = target * step;
    if (!point) return;
    const { paragraph, offset } = point;
    if (chapterIndex !== index || paragraph !== paragraphIndex || offset !== charOffset) go(paragraph, offset);
  }

  return { page, last, turn };
}
