import { chapterText, type Book } from "./model.ts";

export function exportText(book: Book): string {
  return book.chapters.map((chapter) => `${chapter.title}\n\n${chapterText(chapter)}`).join("\n\n\n").trim() + "\n";
}

export function exportMarkdown(book: Book): string {
  return book.chapters.map((chapter) => `# ${chapter.title}\n\n${chapter.paragraphs.join("\n\n")}`).join("\n\n").trim() + "\n";
}

export function downloadExport(book: Book, format: "txt" | "md"): void {
  const content = format === "md" ? exportMarkdown(book) : exportText(book);
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${book.title}.${format}`;
  anchor.click();
  URL.revokeObjectURL(url);
}
