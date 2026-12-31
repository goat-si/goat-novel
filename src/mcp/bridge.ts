import { createEngine, ToolError, type NovelToolHost } from "./engine.ts";
import { NAMESPACE } from "./schemas.ts";

export function openBridge(host: Window, toolHost: NovelToolHost): () => void {
  const engine = createEngine(toolHost);
  const unregister: (() => void)[] = [];
  let closed = false;
  const app = {
    namespace: NAMESPACE,
    tools: engine.tools,
    async call(name: string, args?: unknown) {
      if (closed || host.__GOAT_APP_MCP__ !== app) throw new ToolError("bridge_closed", "Novel is no longer open.");
      return engine.call(name, args);
    },
  };

  function close() {
    if (closed) return;
    closed = true;
    if (host.__GOAT_APP_MCP__ === app) delete host.__GOAT_APP_MCP__;
    const failures: unknown[] = [];
    for (const stop of unregister.reverse()) {
      try { stop(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, "Failed to unregister Novel tools");
  }

  try {
    const relay = host.goat?.tools;
    if (relay?.handle) {
      for (const { name } of engine.tools) {
        const stop = relay.handle(name, args => app.call(name, args));
        if (typeof stop === "function") unregister.push(stop);
      }
    }
    host.__GOAT_APP_MCP__ = app;
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
