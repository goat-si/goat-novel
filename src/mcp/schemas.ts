import { STAGES } from "../core/model.ts";

export interface Schema {
  readonly type: "object" | "string" | "integer" | "boolean" | "array";
  readonly description?: string;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly items?: Schema;
  readonly enum?: readonly string[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly default?: string | number | boolean;
  readonly additionalProperties?: false | Schema;
  readonly oneOf?: readonly Schema[];
}

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Schema;
  readonly readOnly: boolean;
}

export const NAMESPACE = "app.goat_novel";
const string = (description: string): Schema => ({ type: "string", description });
const integer = (description: string, minimum = 0): Schema =>
  ({ type: "integer", minimum, maximum: Number.MAX_SAFE_INTEGER, description });
const object = (properties: Record<string, Schema>, required: string[] = []): Schema =>
  ({ type: "object", properties, required, additionalProperties: false });

const bookId = string("Book ID. Defaults to the active book.");
const chapterIndex = integer("Zero-based chapter index");
const spoilerSafe: Schema = { type: "boolean", default: true, description: "Stop at the reading cursor." };
const expectedRev = integer("Library rev returned by a recent read. A stale revision applies nothing.");
const section: Schema = { type: "string", enum: ["characters", "foreshadowing", "items", "locations", "timeline"] };
const id = string("Stable entry ID");
const named = { id, name: string("Entry name"), description: string("Entry description") };
const standard = object({ ...named, status: string("Optional status") }, ["id", "name", "description"]);
const character = object({
  ...named,
  aliases: { type: "array", items: string("Alias") },
  knowledge: { type: "object", additionalProperties: string("What the character knows about this topic") },
}, ["id", "name", "description", "aliases", "knowledge"]);
const clue = object({
  id, title: string("Clue title"), plantedIn: string("Where it first appears"),
  resolvedIn: string("Where it is resolved"), status: { type: "string", enum: ["planted", "resolved"] },
}, ["id", "title", "plantedIn", "status"]);
export const entries = { characters: character, foreshadowing: clue, items: standard, locations: standard, timeline: standard };
const note = object({
  id: string("Note ID"), chapterIndex, paragraphIndex: integer("Zero-based paragraph index"),
  quote: string("Exact selection in the paragraph"), offset: integer("UTF-16 offset of the quote, defaults to its first occurrence"),
  body: string("Note text. May be empty for a highlight."),
  kind: { type: "string", enum: ["note", "highlight"] }, color: { type: "string", enum: ["amber", "rose", "blue"] },
}, ["chapterIndex", "paragraphIndex", "quote", "body"]);

export const TOOLS = [
  {
    name: "list_books", readOnly: true, description: "List books and reading progress with the library revision.",
    inputSchema: object({}),
  },
  {
    name: "read_chapter", readOnly: true, description: "Read paragraphs and text. By default, refuse future chapters and stop at the cursor.",
    inputSchema: object({ bookId, chapterIndex, spoilerSafe }, ["chapterIndex"]),
  },
  {
    name: "search_book", readOnly: true, description: "Search paragraphs and return matching excerpts. By default, search only through the cursor.",
    inputSchema: object({ bookId, query: string("Search phrase"), spoilerSafe, limit: { ...integer("Maximum matches", 1), default: 20 } }, ["query"]),
  },
  {
    name: "read_bible", readOnly: true, description: "Read the complete Story Bible or one section, including author-only information.",
    inputSchema: object({ bookId, section }),
  },
  {
    name: "upsert_bible_entry", readOnly: false, description: "Create or replace one Story Bible entry by ID. Supply aliases and knowledge for characters, title and planting details for foreshadowing.",
    inputSchema: object({ bookId, section, entry: { type: "object", oneOf: [character, clue, standard] }, expectedRev }, ["section", "entry", "expectedRev"]),
  },
  {
    name: "write_chapter", readOnly: false, description: "Replace a chapter at the expected library revision and mark the agent edit.",
    inputSchema: object({ bookId, chapterIndex, text: string("Replacement manuscript text"), expectedRev }, ["chapterIndex", "text", "expectedRev"]),
  },
  {
    name: "append_scene", readOnly: false, description: "Append a scene to the manuscript. When omitted, expectedRev defaults to the current revision.",
    inputSchema: object({
      bookId, chapterIndex, title: string("Scene title"), text: string("Scene text"),
      stage: { type: "string", enum: STAGES, default: "쓰기" }, beat: string("Optional beat"), expectedRev,
    }, ["chapterIndex", "text"]),
  },
  {
    name: "manage_notes", readOnly: false, description: "List notes or supply expectedRev to add, update or remove one. Add and update require note. Update and remove require a note ID.",
    inputSchema: object({ bookId, action: { type: "string", enum: ["list", "add", "update", "remove"] }, noteId: string("Note ID"), note, spoilerSafe: { type: "boolean", default: true, description: "Only access fully read quotes by default. Authors can explicitly request all notes with false." }, expectedRev }, ["action"]),
  },
  {
    name: "export_manuscript", readOnly: true, description: "Export the entire manuscript including unread chapters as TXT or Markdown.",
    inputSchema: object({ bookId, format: { type: "string", enum: ["txt", "md"], default: "txt" } }),
  },
] as const satisfies readonly ToolDefinition[];

export function toolDefinition(name: string) {
  return TOOLS.find(tool => tool.name === name);
}
