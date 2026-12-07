# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

typlanets is a browser-based Typst editor: SvelteKit 3 (Svelte 5, runes forced on for all project files) deployed to Cloudflare Workers (**Free plan assumed**: 50 subrequests and ~10ms CPU per request) via `@sveltejs/adapter-cloudflare`. Typst compilation runs **entirely in the browser** via typst.ts WASM; the Worker only handles auth, GitHub sync, fonts, package proxying, and published artifacts. Code comments and UI strings are Japanese — follow that convention.

## Commands

```sh
npm run dev          # Vite dev server (Cloudflare bindings emulated via wrangler/.wrangler)
npm run build        # Production build → .svelte-kit/cloudflare
npm run check        # svelte-kit sync + svelte-check (keep at 0 errors / 0 warnings)
npm test             # Vitest unit tests (src/**/*.test.ts, pure logic only; uses vitest.config.ts, not vite.config.ts)
npx vitest run src/lib/slideParser.test.ts   # single test file
npm run wasm         # regenerate static/wasm/* after upgrading @myriaddreamin/typst-ts-*
npm run notices      # regenerate static/third-party-notices.txt after changing dependencies

npx wrangler d1 migrations apply typlanets-db --local   # or --remote
npx wrangler types   # regenerate worker-configuration.d.ts after changing bindings/.dev.vars
```

Local secrets live in `.dev.vars` (gitignored): `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY` (base64 32-byte AES-GCM key).

## Conventions that bite

- **Imports use `#lib/...` (package.json `imports`), not `$lib`.** The target must be an exact file: write `#lib/paths.ts`, `#lib/storage/index.ts`, `#lib/ui/toast.svelte.ts`; `.svelte` files resolve as-is. Use `./` only for same-directory siblings; never `../` (always `#lib/...`).
- **No `{@html}` for typst output.** typst.ts SVG carries global CSS (`svg { fill: none }` etc.) — render it via `src/lib/editor/SvgView.svelte` (Shadow DOM).
- **No `window.alert/confirm/prompt`.** Use `dialogs` (`#lib/ui/dialogs.svelte.ts`) and `toast` (`#lib/ui/toast.svelte.ts`); hosts are mounted in `src/routes/+layout.svelte`.
- UI primitives live in `src/lib/ui/` (Button, IconButton, Modal on native `<dialog>`, Menu, Popover, SegmentedControl, Badge, Banner). Colors/sizes come from CSS tokens in `src/app.css` (theme "Night Sky", light/dark via `prefers-color-scheme` + `:root[data-theme]`). Gradient (`--grad-sky`) is reserved for brand surfaces (headers, primary buttons, viewer chrome).
- UI strings are Japanese source text; `src/lib/ui/i18n.en.ts` maps them to English (`t('…')`). Missing keys fall back to the Japanese text.
- lucide has no brand icons — use `#lib/ui/GitHubIcon.svelte`.

## Architecture

### Client (most logic)

- **Projects live in IndexedDB** (`src/lib/storage/`, `projectRepo`), connections cached via `storage/idb.ts`. A `Project` = `files` (text | binary `Uint8Array`), `entryFile`, `mode` (`pdf`|`slide`), `slideAspect`, `preloadFiles` (compile-only, never pushed), `publishedArtifact`.
- **`src/lib/compiler.ts`**: one typst.ts `TypstSnippet` instance; **all compiles go through a serial queue** (`enqueue`). Files are diff-synced into the virtual FS under `/project/` (only changed files re-mounted). `compilePreview` is latest-wins (returns `null` when superseded); `compileSvg`/`compilePdf` never get dropped. Slide paper size is applied via a generated wrapper entry (`__typlanets_entry__.typ`: `#set page(...)` + `#include`) so user line numbers never shift; diagnostics from the wrapper are filtered out. `resetTypst()` re-inits after font changes. The compiler WASM is shipped gzipped (`static/wasm/*.wasm.gz`, Workers asset limit is 25 MiB) and decompressed in the browser.
- **Editor page** (`src/routes/editor/[id]/+page.svelte`) is thin glue over:
  - `editor/projectSession.svelte.ts` — `ProjectSession`: project as immutable `$state.raw` (always replace, never mutate), active file `{scope,path}`, debounced autosave with `flush()` (called on navigation/unload/visibility/Ctrl+S), `changeGeneration` for push-dirty tracking, slide deck ops.
  - `editor/githubSync.svelte.ts` — link state, push (generation-based dirty detection), auto-push mode.
  - Components: `EditorHeader`, `FileTree`, `SlideCardList`, `PreviewPane`, `GitHubPanel`.
- **Slides** (`src/lib/slideParser.ts`): `serializeSlides(parseSlides(src)) === src` always holds (every char is in a card's `leadingDelimiter`/`content` or `deck.trailing`). After structural edits call `normalizeDeck()` to fix `#pagebreak()` placement. Covered by `slideParser.test.ts`.
- `src/lib/paths.ts` `normalizeProjectPath` is the single validator for user-entered paths (rejects `..`, control chars).
- `client/projectZip.ts` (fflate): zip backup/restore. Files at their own paths + `.typlanets.json` manifest + `.typlanets/preload/`; export-all = one folder per project. `publishedArtifact` is never exported.
- User-added fonts (`userFonts.ts` `addUserFont`) are browser-only by default and must not touch the network then; only the opt-in sync (confirmed with a license warning) uploads to R2, marked by `cloudId`.
- New projects get only a font preamble: `fontCatalog.ts` `buildFontPreamble(DefaultFonts)` (latin / ja / math, `null` = don't specify → may be empty). The setting lives in `client/preferences.svelte.ts` and D1 `user_settings.default_fonts` (JSON).
- Folders: `Project.folders` / `preloadFolders` hold explicitly created (possibly empty) folders; other folders are derived from file paths (`ProjectSession.folders(scope)`). Empty folders survive zip (directory entries) but not GitHub push (git has no empty dirs).
- Project-list folders are separate from those: `Project.projectFolder` holds the folder path (`parent/child`, helpers in `client/folderPaths.ts`); `client/projectFolders.svelte.ts` (localStorage) keeps empty folders and collapse state. Only export-all zips carry `projectFolder`.
- Editor extras: `editor/completion.ts` adds a project-aware CodeMirror completion source (file paths in `#image("…")`/`#import`, labels from other files) via `EditorState.languageData` — the source function must be created once, not per call. `editor/projectSearch.ts` + `ProjectSearch.svelte` (sidebar tab, Ctrl+Shift+F) use `ProjectSession.textFiles()` / `replaceInFiles()`.
- Home page (`routes/(app)/+page.svelte`) is glue: create/import/export logic is in `client/projectIO.ts`, folder operations in `client/projectFolderOps.ts`, and its dialogs in `src/lib/home/`.
- `components/SlideShow.svelte`: fullscreen presentation shared by `PreviewPane` (SvgView pages) and `/v/[slug]` (img pages).
- `src/service-worker/index.ts` (own `tsconfig.json`; uses `$app/manifest`): precaches build files + `/` + an editor shell (`/editor/[id]` is `ssr = false`), cache-first for `/wasm`, `/fonts`, `/api/packages/preview`, public `/api/fonts/<id>/<file>`; no `skipWaiting`. Not active under `npm run dev` — test with `npm run build && npx wrangler dev`.
- Shared client modules: `client/session.svelte.ts` (login state, login URL with `return_to`), `client/github.ts` (link API, `pushProject`, git blob SHA), `client/preferences.svelte.ts` (default fonts; localStorage when logged out), `client/tarball.ts` (GitHub import tar.gz parsing).

### Device sync (signed in only)

- Items are `project:<id>`, `template:<path>` (global preload) and `folders` (`sync/keys.ts`). Newer edit time wins; `sync/plan.ts` is the pure decision function, `sync/codec.ts` the lossless payload format, `client/sync.svelte.ts` the runner.
- Storage layers report changes through `sync/changes.ts`. A missing local item is only a deletion if it was recorded there; the `putSynced*` / `removeSynced*` functions keep timestamps and don't notify.
- A project's stamp is `max(updatedAt, movedAt)`. The editor holds a Web Lock (`sync.hold`) so background sync doesn't replace the open project.
- Server: D1 `sync_items` + R2 `sync/{userId}/…`; the Worker stores bytes without parsing them, and writes only apply when the stamp is newer (409 otherwise).

### Server (Cloudflare Worker)

- Bindings `DB` (D1) and `BUCKET` (R2), accessed via `import { env } from 'cloudflare:workers'`. D1 queries live in `src/lib/server/db/` split by domain (`users`, `githubConnection`, `githubLinks`, `fonts`, `sync`).
- **Auth model: logged-out users are local-only.** There is no shared/anonymous server user. `src/hooks.server.ts` resolves `locals.user` from the session cookie (`__Host-typlanets_session` on https; SHA-256 hash stored in `sessions`), then **returns 401 for every `/api/**` route not in `PUBLIC_API_RULES`** — add new public endpoints there explicitly. Routes still call `requireUser(locals)` for typing. hooks also rejects cross-origin mutations (Origin / Sec-Fetch-Site) and sets security headers.
- In API routes, return `json(..., { status })` rather than `throw error()` (dev SSR dep-optimization can duplicate `@sveltejs/kit` and turn HttpErrors into 500s; `vite.config.ts` also excludes kit from SSR optimizeDeps).
- OAuth (`api/auth/github/*`): state + PKCE in a cookie scoped to `/api/auth/github`, sanitized `return_to`, session rotation on login. `logout` = this browser's session; `disconnect` = revoke GitHub grant + delete token + all sessions.
- GitHub import streams the repo tarball through the Worker (1 subrequest, size-capped) and the browser extracts it. Push inlines text files into the tree API and only uploads binaries whose client-computed blob SHA differs (≤35 per push).
- Published artifacts: client compiles SVG pages (+ optional PDF) → `POST /api/artifacts` (multipart). D1 `published_artifacts` (with `byte_size` for per-user quotas) + R2 `published/{id}/`. Public viewer `/v/[slug]` shows pages via `<img>`; SVGs are served with a script-blocking CSP.
- Schema changes: add a new numbered file in `migrations/`.
