import { callForMcp, type McpEngine } from "./engine.ts";

export interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export function isRequest(value: unknown): value is RpcRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<RpcRequest>;
  return request.jsonrpc === "2.0" && typeof request.method === "string"
    && (request.id == null || typeof request.id === "string" || Number.isSafeInteger(request.id));
}

function failure(id: RpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

export async function answer(engine: McpEngine, request: RpcRequest) {
  const { id, params } = request;
  if (id == null) return null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  switch (request.method) {
    case "initialize":
      return reply({
        protocolVersion: "2025-11-25", capabilities: { tools: {} },
        serverInfo: { name: "goat-novel", title: "GOAT Novel", version: "0.1.0" },
      });
    case "ping": return reply({});
    case "tools/list":
      return reply({ tools: engine.tools.map(tool => ({ ...tool, annotations: { readOnlyHint: tool.readOnly } })) });
    case "tools/call":
      if (typeof params?.name !== "string") return failure(id, -32602, "Missing tool name");
      return reply(await callForMcp(engine, params.name, params.arguments));
    default: return failure(id, -32601, "Unknown method");
  }
}

export async function answerLine(engine: McpEngine, line: string) {
  let request: unknown;
  try { request = JSON.parse(line); }
  catch { return failure(null, -32700, "Parse error"); }
  if (!isRequest(request)) return failure(null, -32600, "Invalid request");
  return answer(engine, request);
}
