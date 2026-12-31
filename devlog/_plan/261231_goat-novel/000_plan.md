# 000 — goat-novel


- Request / Class: C4 | Write scope: `goat-app.json`, `src/`, `tests/`, `mcp-server/`, `e2e/`, `.github/workflows/`, build/config/docs
- Done when: a fresh build emits one self-contained `dist/index.html` at or below 2 MiB and the contract, core, storage, MCP, UI, E2E and hygiene gates pass on the same commit
- Research: inline below (attest `"record":"000_plan.md"`)

## Wiring

| File | Action | Change | Verifier |
|---|---|---|---|
| `goat-app.json` | add | Level 1 manifest for `goat-novel`, `goat_novel`, tab default, five visible sidebar rows, exact permissions and nine MCP schemas | `tests/manifest.test.ts` |
| `src/core/{model,seed,decode,split,epub,reader,writer,export}.ts` | add | Browser-safe book model, demo seed, text/EPUB import, chapter split/merge, strict cursor slice, Story Bible, notes, history and exports | `tests/core/*.test.ts` |
| `src/storage/{types,goat,indexeddb,document}.ts` | add | GOAT revision adapter with conflict copies and live change subscription plus IndexedDB/BroadcastChannel fallback | `tests/storage/*.test.ts` |
| `src/mcp/{schemas,engine,bridge}.ts` and `mcp-server/*` | add | One schema source for nine tools, browser bridge and standalone line-delimited stdio server | `tests/mcp/*.test.ts` |
| `src/App.tsx`, `src/main.tsx`, `src/styles.css` | add | Reader and Writer studio with three themes, spreads, notes, Bible, sidebar and GOAT chip/tool wiring | `tests/ui/*.test.ts`, Playwright |
| `vite.config.ts`, `package.json`, `index.html`, `tsconfig.json` | add | React/Vite single-file build and test scripts | `npm run typecheck`, `npm run build` |
| `.github/workflows/ci.yml`, `e2e/*` | add | Typecheck, unit, bundle-size, MCP stdio and responsive Playwright gates | GitHub Actions and local fresh run |

## Lanes

| Lane | Handle | Answer |
|---|---|---|
| Hanjjok reader and import patterns | Read-only review | Keep MaruBuri-like reading measures and robust encoding detection. Web EPUB needs a browser-safe ZIP/parser and sanitized text extraction. |
| GOAT bridge and stdio counter-evidence | Read-only review | Canvas tests do not prove a real host. Old bridges may hide revision conflicts, missing `onChange` loses live updates, and stdio is sequential. |
| GOAT sidebar v1.1 contract lookup | Read-only review | Direct row array, neutral draft indicator and optional onOpen. 256 KiB per value, 10 MiB per app. |

## Sources

| ID | Source | Opened | Supports |
|---|---|---|---|
| S1 | `goat-canvas/docs/M0-CONTRACTS.md:3-31` | opened 2026-12-31 | v1 manifest and `window.goat` storage, composer and tool bridge contracts |
| S2 | `goat-canvas/src/mcp/schemas.ts:1-150` | opened 2026-12-31 | single schema source and manifest parity pattern |
| S3 | `goat-canvas/src/storage/goat.ts:1-36` | opened 2026-12-31 | revision adapter shape and old-bridge limitations |
| S4 | `hanjjok/design/web/tokens.css:1-19` | opened 2026-12-31 | Korean reading typography, spacing, paper/dark tokens |
| S5 | `hanjjok/src/core/decode.ts:137-177` | opened 2026-12-31 | UTF-8, UTF-16, EUC-KR and CP949 detection behavior |
| S6 | `hanjjok/src/core/epub.ts:1-180` | opened 2026-12-31 | EPUB spine, TOC and markup extraction patterns |

## Alternatives

- Use bounded client-side ZIP inflation and inert XML text extraction. This keeps the browser bundle self-contained and avoids host-specific APIs.
- Use a typed in-memory book document as the source of truth and serialize one versioned commit key, with large immutable parts written first. This makes tool calls, undo, export and storage share one atomic state path.

## Decisions changed

| Decision | Before | After | Caused by |
|---|---|---|---|
| EPUB implementation | Reuse Hanjjok Node ZIP and Buffer code | Browser-safe ZIP with strict XML/XHTML text sanitization and no external resource resolution | S6 and user contract |
| Storage compatibility | Trust Canvas fallback behavior | Detect revision support, preserve `expectedRev: 0`, record conflicts, and expose a restore path while surfacing legacy bridge limitations | S1, S3 and research lane |
| UI direction | Generic dashboard | Literary studio using MaruBuri-like reading typography, warm paper surfaces and narrow action rails | S4 and `design review` |

## Counter-evidence
- The host can report a conflict without a copy key. Verify a matching stored copy or create one before replacing local work. Incomplete writes never publish a root.
- An explicit author request may read the entire manuscript. The boundary applies to default reader queries and shared excerpts. Never put full chapters in a default response, a sidebar row or chip.
- GOAT web types.ts:3–18 and sidebarItems.ts:3–26 describe the row contract. Bridge mocks exercise the app side only.

## Acceptance and activation
- Run `npm run verify` (typecheck, Vitest including a clean isolated rebuild vs committed dist, then production Playwright on port 4193). CI runs the same checks. No scripts, handlers, URLs or resource requests from EPUB. Test malformed archives, CP949 extensions, UTF-16, TXT, MD, bilingual headings, split and merge.
- Versioned books contain scenes with stages, Bible entries for people, knowledge, objects, locations, timeline and planted or resolved clues, and anchored notes, highlights, bookmarks and readingCursor. Seed, import or edit → serialize → validate on load → render, export TXT/MD or dispatch through a common engine. Undo and redo keep revisions monotone.
- Test invalid, mid-paragraph, astral and future cursors (exclusive UTF-16 offset), fail closed, slice before search. Test revisions including initial zero, 409 with keepConflict, recovery without overwriting the winner, push events, BroadcastChannel peers and rejected storage writes.
- Assert v1 manifest identity, minimum 0.1.5, all four slots, tab default, declarative Novel sidebar, no fake action, permissions, tool schemas and read flags. Exercise list_books, read_chapter, search_book, read_bible, upsert_bible_entry, write_chapter with expectedRev, append_scene, manage_notes, export_manuscript through shared validation and stdio.
- Exercise chapter two demo, import, typography, one/two pages, bookmark, selection/chip, notes, writer transition, five stages, counts, agent pulse and Bible across 1440×900, 440×820 and 390×844 in Paper, Sepia and Ink. Inspect captures and console errors. Audit code and rendered design independently, resolve P0/P1, check hygiene, rerun at HEAD, push main and report.

## Done

- The release check compares the committed HTML with an isolated production build, then exercises it at all three viewport sizes. Hosted results are recorded against the commit in GitHub Actions.

## Required contract probes after review
- Verify all nine registrations and invocations on window.goat.tools.handle (bare name), window.__GOAT_APP_MCP__.call (bare and app.goat_novel names) and stdio (MCP initialize, list and call). Check handler cleanup and reject unknown fields.
- Mandatory Playwright assertions cover default spoilerSafe:true refusal of a future chapter, exclusion of future text from matches and selection chips even across a cursor, immediate agent highlight on append_scene, and zero page errors or console errors in every case.
