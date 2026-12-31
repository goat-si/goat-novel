import { closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createSeedLibrary, parseLibrary } from "../src/core/library.ts";
import { ToolError, type NovelToolHost } from "../src/mcp/engine.ts";

function read(path: string): string | undefined {
  try { return readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function acquire(path: string) {
  for (let i = 0; i < 12; i++) {
    try { return openSync(path, "wx", 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await delay(15);
    }
  }
  throw new ToolError("conflict", "Document is busy. Read it again and retry.");
}

// The exclusive sibling doubles as the lock and the candidate document. Rename
// publishes the entire write and releases the lock in one filesystem operation.
async function publish(path: string, snapshot: string | undefined, data: string) {
  const candidate = path + ".lock";
  const fd = await acquire(candidate);
  let published = false;
  try {
    try {
      if (read(path) !== snapshot) throw new ToolError("conflict", "Document changed. Read it again and retry.");
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(candidate, path);
    published = true;
  } finally {
    if (!published) unlinkSync(candidate);
  }
}

export function documentHost(path?: string): NovelToolHost {
  let library = createSeedLibrary();
  let snapshot: string | undefined;
  const getRev = () => library.revision ?? 1;
  return {
    getLibrary() {
      if (path) {
        const data = read(path);
        if (data === undefined && snapshot !== undefined) throw new ToolError("not_found", "Document was removed.");
        if (data !== undefined && data !== snapshot) {
          try { library = parseLibrary(JSON.parse(data)); }
          catch { throw new ToolError("invalid_library", "Invalid Novel document. No changes were made."); }
          snapshot = data;
        }
      }
      return library;
    },
    getRev,
    async commit(next, expectedRev) {
      if (expectedRev !== getRev()) throw new ToolError("conflict", "Read the latest revision.");
      const rev = expectedRev + 1;
      const updated = parseLibrary({ ...next, revision: rev });
      if (path) {
        const data = JSON.stringify(updated) + "\n";
        await publish(path, snapshot, data);
        snapshot = data;
      }
      library = updated;
      return { library, rev };
    },
  };
}
