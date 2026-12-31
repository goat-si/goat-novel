# GOAT Novel · 한쪽 Web

An MIT-licensed Korean-first novel reader and writing studio. The Level 1 app lives in one self-contained `dist/index.html` and works in a modern browser or inside GOAT.

## Features

- TXT, Markdown and EPUB import with UTF-8, UTF-16, EUC-KR and CP949 detection
- Korean and English chapter detection, manual split and merge, one- and two-page reading layouts, bookmarks, highlights and margin notes
- Paper, sepia and ink styles. Until you pick one, the app follows the light or dark mode of GOAT or the system
- An exclusive reading cursor that bounds default chapter reads, search results, notes and GOAT composer excerpts
- A five-stage scene workflow, live Korean character counts, manuscript pages and an editable Story Bible for characters, knowledge, foreshadowing, objects, locations and timeline
- Atomic edit history, conflict copies, live changes, TXT and Markdown export
- Nine tools available in the GOAT bridge, the in-page MCP API and standalone stdio

## Run

Use Node.js 22.18 or later.

```sh
npm ci
npm run dev
```

For a production build and the complete test suite:

```sh
npm run build
npx playwright install chromium
npm run verify
```

The bundle check rebuilds the application and compares its exact bytes with the committed HTML. Browser tests run the production preview on port 4193 at desktop, right-dock and mobile widths.

## Reading and writing

Open **서재** to choose a book or start a blank manuscript. Drop a file onto the studio or choose **가져오기**. The included story opens in chapter two. Click a word to set the reading boundary, use the arrows to turn pages, and select a passage for a highlight, note or GOAT excerpt. On narrow screens the table of contents opens as a drawer and the book uses a single page.

**여기서 이어 쓰기** opens the current chapter for editing. Use the scene menu to add a scene, then choose 설계, 쓰기, 다듬기, 검사 or 기록. In **장 관리**, split at a paragraph break, merge with the next chapter or add a chapter. The count uses Unicode code points and estimates one manuscript sheet per 200 characters including spaces. Undo and redo are local to this session.

The importer extracts text from well-formed, unencrypted EPUB content in spine order. It drops active content and external resources. Unsupported markup and damaged archives can be rejected. Text encoding detection without a byte order mark is heuristic. Keep the original files and use TXT or Markdown export for manuscript backups. Exports do not include notes, progress or Story Bible records.

## GOAT integration

The `goat-app.json` manifest declares `goat-novel` with the `app.goat_novel` namespace. The app registers every tool through `window.goat.tools.handle` and `window.__GOAT_APP_MCP__`. Inside GOAT it uses revision-aware storage with conflict copies and live change events. A standalone browser uses IndexedDB and BroadcastChannel.

The reader clips text before a tool can search or return it. A deliberate author request with `spoilerSafe: false` can access full text. The Story Bible and manuscript export are author operations and can include unread material.

The browser tool revision is specific to the mounted app. Use the latest returned integer verbatim for each write. Reading positions use zero-based chapter and paragraph indices and an exclusive UTF-16 offset. A write to an earlier passage moves this boundary back to the unchanged prefix. Notes outside it require an explicit author request.

The library is stored as one revisioned snapshot. Larger values are compressed and staged in parts before publishing the root. The app applies a 256 KiB value limit and a 10 MiB storage budget. Large saves need room for the previous and next versions. A stale save preserves a separate draft. **충돌 사본** restores a full library snapshot, and undo returns to the previous version.

The sidebar uses declarative book rows with the active chapter and a quiet status dot. Selected excerpts attach through the GOAT composer bridge.

## Standalone MCP

```sh
npm run --silent mcp
node mcp-server/index.ts --doc library.json
```

Without a document path the process starts with the demo library in memory. With `--doc`, it reads and atomically replaces a versioned JSON library. Tool names accept either the bare name or the `app.goat_novel.` prefix.

The stdio document is separate from browser and GOAT storage. For the exact arguments see [the manifest](goat-app.json).

| Tool | Purpose |
| --- | --- |
| list_books | Read library IDs and the current revision |
| read_chapter | Read a chapter through the cursor |
| search_book | Search the readable prefix |
| read_bible | Read author records |
| upsert_bible_entry | Replace a character, clue, item, location or event |
| write_chapter | Replace one chapter with an expected revision |
| append_scene | Append supplied prose with an optional beat and stage |
| manage_notes | List, add, edit or remove anchored notes |
| export_manuscript | Return the entire TXT or Markdown manuscript |

## License

MIT. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.txt).
