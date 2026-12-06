# Typlanets

**English** | [日本語](README.ja.md)

**Typlanets** is a web app for writing [Typst](https://typst.app/) documents and slides right in your browser. Nothing to install, and no account needed to start.

> 🌐 **https://typlanets.uronemi.workers.dev/**

## Getting started

1. Open the site and create a project (document or slides), or import a `.typ` file, a folder, a zip, or a GitHub repository.
2. Write Typst on the left; the preview updates on the right.
3. Download the PDF, or — when signed in — publish a read-only link.

Your projects are saved automatically in your browser. Sign in with GitHub only if you want sync, GitHub push, or sharing.

## Features

- **Documents and slides** — Write PDF documents, or edit slides as cards and present them fullscreen (in the editor and on shared links).
- **Live preview** — Incremental compilation with inline error messages.
- **Works offline** — Once opened, you can keep editing and compiling without a connection. Installable as a PWA.
- **Japanese typesetting** — Choose default fonts for Latin, Japanese and math. Upload your own fonts; they stay in your browser unless you opt in to sync them.
- **Editor extras** — Completion for Typst functions, project file paths (`#image("…")`) and labels from other files; project-wide search & replace (Ctrl/Cmd + Shift + F) with regex, whole-word and case options; file tree with folders.
- **Typst packages** — `@preview` packages work out of the box.
- **Backup** — Export/import one project or all projects as a zip.
- **Device sync** *(signed in)* — Projects, shared templates and folders sync automatically; the newer edit wins. Limits: 25 MB per item, 300 MB total.
- **GitHub integration** *(signed in)* — Import a repository, link a project to one, push manually or automatically.
- **Publish** *(signed in)* — Share compiled pages (and optionally a PDF) as a read-only link. Up to 50 published items per user.
- **Japanese / English UI**, light / dark theme.

## Your data and privacy

- **Not signed in**: everything stays in your browser (IndexedDB). Compilation also runs locally; your documents are not sent to the server. Clearing site data deletes your projects — use the zip backup.
- **Signed in with GitHub**: project data is sent to the server only for the features you use — device sync, publishing, and GitHub push/import. Fonts you add stay local unless you explicitly enable font sync. Signing out ends the session in this browser; "Disconnect" revokes the GitHub grant and deletes the stored token and all sessions.
- Typst packages and some fonts are fetched on demand when used.

## For developers

Typlanets is a SvelteKit (Svelte 5) app on Cloudflare Workers with D1 and R2. Typst compiles in the browser via typst.ts (WASM); the Worker only handles auth, GitHub sync, fonts, package proxying and published pages. See [CLAUDE.md](CLAUDE.md) for a code tour.

Code layout (`src/lib/`): `client/` browser-only logic (API clients, sync, zip), `server/` Worker-only code (D1/R2, GitHub, auth), `storage/` IndexedDB repository, `sync/` pure sync planning/codec, `editor/` editor-page components and session state, `home/` project-list dialogs, `components/` shared components, `ui/` design-system primitives and i18n. `client/` and `server/` never import each other. Import with `#lib/...` (see CLAUDE.md).

```sh
npm install
cp .dev.vars.example .dev.vars   # optional; only for sign-in features
npx wrangler d1 migrations apply typlanets-db --local
npm run dev
```

`.dev.vars` needs `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` (from a [GitHub OAuth App](https://github.com/settings/developers), callback `http://localhost:5173/api/auth/github/callback`) and `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`). Without it the app runs as local-only.

```sh
npm run check   # svelte-check
npm test        # Vitest
npm run build   # production build (test the service worker with `npx wrangler dev`)
```

**Deploying your own instance**: create the resources (`npx wrangler d1 create typlanets-db`, `npx wrangler r2 bucket create typlanets-assets`), put the D1 ID in `wrangler.jsonc` (`database_id` is a placeholder here), set the three secrets with `npx wrangler secret put`, point the OAuth callback to `https://<your-domain>/api/auth/github/callback`, then `npx wrangler d1 migrations apply typlanets-db --remote && npm run build && npx wrangler deploy`. The code assumes the Workers Free plan (50 subrequests, ~10 ms CPU per request).

Maintenance: run `npm run wasm` after upgrading `@myriaddreamin/typst-ts-*` (the compiler WASM is shipped gzipped because of the 25 MiB asset limit); run `npm run notices` after changing dependencies; add schema changes as new numbered files in `migrations/`.

## License

Source code: [MIT No Attribution (MIT-0)](LICENSE). Bundled and fetched assets keep their own licenses (see [`static/third-party-notices.txt`](static/third-party-notices.txt)):

- `static/wasm/` — typst.ts / Typst (Apache-2.0); the compiler embeds Libertinus Serif, New Computer Modern and DejaVu Sans Mono.
- `static/fonts/` — IPAex fonts ([IPA Font License v1.0](static/fonts/IPA_Font_License_Agreement_v1.0.txt)).
- Fetched on demand: BIZ UDP Gothic/Mincho, STIX Two Math, IBM Plex Mono (SIL OFL 1.1).

Typlanets is an unofficial project and is not affiliated with Typst GmbH.
