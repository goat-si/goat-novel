import { expect, it } from "vitest";
import { createEngine } from "../../src/mcp/engine.ts";
import { answerLine } from "../../src/mcp/rpc.ts";
import { documentHost } from "../../mcp-server/document.ts";

it("rejects broken frames, ignores notifications and continues with request ID zero", async () => {
  const host = documentHost();
  const engine = createEngine(host);
  const line = (body: object) => answerLine(engine, JSON.stringify({ jsonrpc: "2.0", ...body }));
  await expect(answerLine(engine, "{")).resolves.toMatchObject({ id: null, error: { code: -32700 } });
  await expect(line({ id: [], method: "ping" })).resolves.toMatchObject({ error: { code: -32600 } });
  await expect(line({ id: 12, method: "tools/call", params: {} })).resolves.toMatchObject({ id: 12, error: { code: -32602 } });
  await expect(line({ id: 13, method: "unknown" })).resolves.toMatchObject({ id: 13, error: { code: -32601 } });
  const params = { name: "append_scene", arguments: { chapterIndex: 0, text: "ignored" } };
  await expect(line({ method: "tools/call", params })).resolves.toBeNull();
  await expect(line({ method: "tools/call", id: null, params })).resolves.toBeNull();
  expect(host.getRev()).toBe(1);
  await expect(line({ id: 0, method: "ping" })).resolves.toEqual({ jsonrpc: "2.0", id: 0, result: {} });
});
