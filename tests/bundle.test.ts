import { execFile } from "node:child_process";
import { readFile, readdir, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { Window } from "happy-dom";
import manifest from "../goat-app.json";

it("ships exactly the current single-file offline build within 2 MiB", async () => {
  const output = "node_modules/.cache/novel-verify-" + process.pid;
  try {
    await promisify(execFile)(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", output, "--logLevel", "error"], {
      env: { ...process.env, NODE_ENV: "production" },
    });
    expect(await readdir(output)).toEqual(["index.html"]);
    expect(await readdir("dist")).toEqual(["index.html"]);
    const page = await readFile(manifest.runtime.entry);
    expect(page.length).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(page.equals(await readFile(output + "/index.html")), "Run npm run build and commit dist/index.html").toBe(true);
    const html = page.toString();
    expect(html).toContain(await readFile("THIRD_PARTY_NOTICES.txt", "utf8"));
    const dom = new Window({ settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
    try {
      const document = new dom.DOMParser().parseFromString(html, "text/html");
      expect(document.querySelectorAll("script")).toHaveLength(1);
      expect(document.querySelector("script")?.type).toBe("module");
      expect(document.querySelectorAll("style")).toHaveLength(1);
      expect(document.querySelectorAll("[src], [srcset], link[href], iframe, object, embed")).toHaveLength(0);
      expect(document.querySelector("style")?.textContent).not.toMatch(/@import|url\(/i);
    } finally { await dom.happyDOM.close(); }
  } finally { await rm(output, { recursive: true, force: true }); }
}, 60000);
