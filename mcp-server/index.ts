import { once } from "node:events";
import { createInterface } from "node:readline";
import { createEngine } from "../src/mcp/engine.ts";
import { answerLine } from "../src/mcp/rpc.ts";
import { documentHost } from "./document.ts";

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--doc" || !args[1]?.trim())) {
  console.error("Usage: node mcp-server/index.ts [--doc library.json]");
  process.exitCode = 2;
} else {
  const engine = createEngine(documentHost(args[1]));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  // Each call sees the completed revision of the preceding request on this stream.
  for await (const line of lines) {
    const reply = await answerLine(engine, line);
    if (reply && !process.stdout.write(JSON.stringify(reply) + "\n")) await once(process.stdout, "drain");
  }
}
