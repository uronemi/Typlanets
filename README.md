# Typlanets

**English** | [日本語](README.ja.md)

**Typlanets** is a web app for writing [Typst](https://typst.app/) documents and slides right in your browser. Nothing to install, and no account required to get started.

> 🌐 **https://typlanets.uronemi.workers.dev/**

## Getting started

1. Open the site and create a project (document or slides), or import a `.typ` file, a folder, a zip archive, or a GitHub repository.
2. Write Typst on the left; the preview updates live on the right.
3. Download the PDF, or — when signed in — publish a read-only link.

Your projects are saved automatically in your browser. Sign in with GitHub only if you want device sync, GitHub push, or link sharing.

## Features

- **Documents and slides** — Write PDF documents, or edit slides as cards and present them fullscreen (both in the editor and via shared links).
- **Live preview** — Incremental compilation with inline error messages.
- **Works offline** — Once opened, you can keep editing and compiling without an internet connection. Installable as a PWA.
- **Japanese typesetting** — Choose default fonts for Latin, Japanese, and math. Upload your own fonts; they stay in your browser unless you opt in to sync them.
- **Editor extras** — Autocomplete for Typst functions, project file paths (`#image("…")`), and labels from other files; project-wide search & replace (Ctrl/Cmd + Shift + F) with regex, whole-word, and case-sensitivity options; file tree with folders.
- **Typst packages** — `@preview` packages work out of the box.
- **Backup** — Export and import individual projects or all projects as a zip archive.
- **Device sync** *(signed in)* — Projects, shared templates, and folders sync automatically; the newer edit wins. Limits: 25 MB per item, 300 MB total.
- **GitHub integration** *(signed in)* — Import a repository, link a project to one, and push manually or automatically.
- **Publish** *(signed in)* — Share compiled pages (and optionally a PDF) via a read-only link. Up to 50 published items per user.
- **Interface** — Japanese and English UI, with light and dark themes.

## Your data and privacy

- **Not signed in:** Everything stays in your browser (IndexedDB). Compilation also runs locally; your documents are never sent to the server. Clearing site data deletes your projects, so use the zip backup to keep a copy.
- **Signed in with GitHub:** Project data is sent to the server only for the features you use — device sync, publishing, and GitHub push/import. Custom fonts stay local unless you explicitly enable font sync. Signing out ends the session in this browser; "Disconnect" revokes the GitHub grant and deletes the stored token and all sessions.
- Typst packages and some fonts are fetched on demand when used.

## For developers

Typlanets is a SvelteKit (Svelte 5) app running on Cloudflare Workers with D1 and R2. Typst compiles in the browser via typst.ts (WASM); the Worker only handles auth, GitHub integration, fonts, package proxying, and published pages. See [CLAUDE.md](CLAUDE.md) for a code tour.

### Code layout (`src/lib/`)

- `client/` — Browser-only logic (API clients, sync, zip)
- `server/` — Worker-only code (D1/R2, GitHub, auth)
- `storage/` — IndexedDB repository
- `sync/` — Pure sync planning and codec
- `editor/` — Editor-page components and session state
- `home/` — Project-list dialogs
- `components/` — Shared components
- `ui/` — Design-system primitives and i18n

`client/` and `server/` never import each other. Use `#lib/...` for internal imports (see [CLAUDE.md](CLAUDE.md)).

### Local development

```sh
npm install
cp .dev.vars.example .dev.vars   # optional; only needed for sign-in features
npx wrangler d1 migrations apply typlanets-db --local
npm run dev
```

`.dev.vars` requires `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (from a [GitHub OAuth App](https://github.com/settings/developers) with callback URL `http://localhost:5173/api/auth/github/callback`) as well as `TOKEN_ENCRYPTION_KEY` (generated via `openssl rand -base64 32`). Without it, the app runs in local-only mode.

```sh
npm run check   # svelte-check
npm test        # Vitest
npm run build   # production build (test the service worker with `npx wrangler dev`)
```

### Deploying your own instance

1. Create the Cloudflare resources (`npx wrangler d1 create typlanets-db` and `npx wrangler r2 bucket create typlanets-assets`).
2. Put your D1 ID into `wrangler.jsonc` (`database_id` is a placeholder in this repo).
3. Register the three secrets with `npx wrangler secret put`, and set the OAuth callback URL to `https://<your-domain>/api/auth/github/callback`.
4. Run migrations and deploy:

```sh
npx wrangler d1 migrations apply typlanets-db --remote && npm run build && npx wrangler deploy
```

The codebase is designed around the Workers Free plan (50 subrequests and ~10 ms CPU time per request).

### Maintenance

- After upgrading `@myriaddreamin/typst-ts-*`, run `npm run wasm` (the compiler WASM is shipped gzipped to stay under the 25 MiB static asset limit).
- After changing dependencies, run `npm run notices`.
- Add database schema changes as new numbered files in `migrations/`.

## License

Source code is licensed under [MIT No Attribution (MIT-0)](LICENSE). Bundled and fetched assets keep their own licenses (see [`static/third-party-notices.txt`](static/third-party-notices.txt)):

- `static/wasm/` — typst.ts / Typst (Apache-2.0); the compiler embeds Libertinus Serif, New Computer Modern, and DejaVu Sans Mono.
- `static/fonts/` — IPAex fonts ([IPA Font License v1.0](static/fonts/IPA_Font_License_Agreement_v1.0.txt)).
- Fetched on demand — BIZ UDP Gothic/Mincho, STIX Two Math, and IBM Plex Mono (SIL OFL 1.1).

Typlanets is an unofficial project and is not affiliated with Typst GmbH.