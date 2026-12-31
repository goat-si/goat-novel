import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function singleFile(): Plugin {
  return {
    name: "goat-novel-single-file",
    enforce: "post",
    apply: "build",
    generateBundle(_options, bundle) {
      const page = bundle["index.html"];
      if (!page || page.type !== "asset") throw new Error("index.html is missing from the bundle");
      let html = String(page.source);
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type === "chunk") {
          const source = item.code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "\\x3C!--");
          const tag = new RegExp(`<script[^>]*src="[^"]*${escapeRegExp(name)}"[^>]*></script>`);
          if (!tag.test(html)) throw new Error(`${name} is not referenced by index.html`);
          html = html.replace(tag, "").replace("</body>", () => `<script type="module">${source}</script>\n</body>`);
          delete bundle[name];
        } else if (name.endsWith(".css")) {
          const tag = new RegExp(`<link[^>]*href="[^"]*${escapeRegExp(name)}"[^>]*>`);
          if (!tag.test(html)) throw new Error(`${name} is not referenced by index.html`);
          html = html.replace(tag, () => `<style>${String(item.source)}</style>`);
          delete bundle[name];
        } else if (name !== "index.html") {
          throw new Error(`${name} would be a separate file. Import it so that it is inlined.`);
        }
      }
      const notices = ["LICENSE", "THIRD_PARTY_NOTICES.txt"].map(path => readFileSync(path, "utf8")).join("\n");
      if (notices.includes("*/")) throw new Error("Invalid license comment");
      page.source = html.replace(/^[ \t]+$/m, "").replace('<script type="module">', tag => tag + "/*\n" + notices + "*/\n");
      if (Buffer.byteLength(page.source) > 2 * 1024 * 1024) throw new Error("GOAT Novel exceeds 2 MiB");
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), singleFile()],
  build: { target: "es2022", modulePreload: false, assetsInlineLimit: 1_000_000, cssCodeSplit: false },
  test: { include: ["tests/**/*.test.ts"], environment: "node", maxWorkers: 2 },
});
