import type { WriteOptions } from "./storage/types.ts";

interface GoatStorageChange { readonly key: string; readonly rev: number; readonly op: "set" | "delete"; readonly source: string }
interface GoatStorageBridge {
  get(key: string): Promise<string | null>;
  getWithRev?(key: string): Promise<{ value: string; rev: number } | null>;
  set(key: string, value: string, options?: WriteOptions): Promise<{ rev: number } | null | undefined>;
  delete(key: string, options?: WriteOptions): Promise<boolean>;
  keys(prefix?: string): Promise<string[]>;
  onChange?(callback: (event: GoatStorageChange) => void): () => void;
}
interface GoatComposer { attachChip(chip: { appId: string; kind: string; id: string; label: string; summary?: string; meta?: Record<string, unknown> }): Promise<void> }
interface GoatSidebar { onOpen?(listener: (row: {id: string; payload?: unknown})=>void): ()=>void; setItems(items: readonly { id: string; title: string; subtitle?: string; active?: boolean; dotColor?: "neutral" | "accent" | "warn"; openSlot?: "right_dock" | "tab"; payload?: unknown }[]): void }
interface GoatBridge { storage?: GoatStorageBridge; composer?: GoatComposer; tools?: { handle(name: string, fn: (args: unknown) => unknown | Promise<unknown>): () => void }; sidebar?: GoatSidebar }
declare global { interface Window { goat?: GoatBridge; __GOAT_APP_MCP__?: { namespace: string; tools: readonly unknown[]; call(name: string, args?: unknown): Promise<unknown> } }
}
