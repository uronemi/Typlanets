# CLAUDE.md

本リポジトリにおける Claude Code の開発ガイドライン。

## 概要

**typlanets** はブラウザベースの Typst エディタ。
- **構成**: SvelteKit 3（Svelte 5 / runes 強制）＋ Cloudflare Workers（`@sveltejs/adapter-cloudflare`）
- **制約**: Cloudflare Workers **Free プラン前提**（1リクエストあたり 50 サブリクエスト / CPU 約10ms）
- **実行モデル**: Typst コンパイルは `typst.ts` WASM により**完全にブラウザ上で実行**。Worker は認証、GitHub 同期、フォント、パッケージプロキシ、公開アーティファクトのみを担当する。
- **言語規約**: コードコメントおよび UI 文字列は**日本語**で記述する。

## コマンド

```sh
npm run dev          # Vite 開発サーバー（Cloudflare バインディングは wrangler でエミュレート）
npm run build        # 本番ビルド → .svelte-kit/cloudflare
npm run check        # svelte-kit sync + svelte-check（0 errors / 0 warnings を維持）
npm test             # Vitest 単体テスト（src/**/*.test.ts、vitest.config.ts を使用）
npx vitest run src/lib/slideParser.test.ts  # 単一テスト実行
npm run wasm         # @myriaddreamin/typst-ts-* 更新後に static/wasm/* を再生成
npm run notices      # 依存関係変更後に static/third-party-notices.txt を再生成

npx wrangler d1 migrations apply typlanets-db --local  # または --remote
npx wrangler types   # バインディング / .dev.vars 変更後に worker-configuration.d.ts を再生成
```

ローカルシークレットは `.dev.vars`（gitignore 済み）に配置：`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`（base64 32-byte AES-GCM 鍵）。

## 必須規約（ハマりやすい点）

- **インポートパス**: `$lib` ではなく package.json の `#lib/...` を使う。拡張子付きの正確なファイル指定が必須（例: `#lib/paths.ts`, `#lib/ui/toast.svelte.ts`）。`./` は同ディレクトリのみ、`../` は禁止。
- **Typst 出力の描画**: `{@html}` 禁止。`typst.ts` の SVG にはグローバル CSS が含まれるため、Shadow DOM を使う `src/lib/editor/SvgView.svelte` 経由で描画する。
- **ダイアログ・通知**: `window.alert/confirm/prompt` 禁止。`dialogs`（`#lib/ui/dialogs.svelte.ts`）と `toast`（`#lib/ui/toast.svelte.ts`）を使う（ホストは `src/routes/+layout.svelte`）。
- **API のエラー返却**: `throw error()` ではなく `json(..., { status })` を返す（dev SSR の dep-optimization による 500 化防止）。
- **UI・スタイル・i18n**:
  - プリミティブは `src/lib/ui/` に集約。色・サイズは `src/app.css` の CSS トークン（テーマ "Night Sky"）を使用。グラデーション（`--grad-sky`）はブランド面専用。
  - UI 文字列は日本語をソースとし、`src/lib/ui/i18n.en.ts` で英訳（`t('…')`、未定義キーは日本語にフォールバック）。
  - GitHub アイコンは `#lib/ui/GitHubIcon.svelte` を使う（lucide にブランドアイコンがないため）。

## アーキテクチャ

### クライアント（主要ロジック）

| 領域 | パス | 要点 |
|---|---|---|
| **永続化** | `src/lib/storage/` | プロジェクトは IndexedDB（`projectRepo` / `idb.ts` で接続キャッシュ）。`files`, `entryFile`, `mode`（`pdf`\|`slide`）, `slideAspect`, `preloadFiles`（コンパイル専用・push 対象外）, `publishedArtifact` を保持。 |
| **コンパイラ** | `src/lib/compiler.ts` | 単一 `TypstSnippet` を**シリアルキュー（`enqueue`）**で実行。仮想 FS `/project/` へ差分同期。`compilePreview` は最新優先（後続があれば `null`）、`compileSvg`/`compilePdf` は間引かない。スライド用紙サイズはラッパー `__typlanets_entry__.typ` で適用し行番号ズレを防止。WASM は gzip 配布（25 MiB 制限対策）しブラウザで展開。フォント変更後は `resetTypst()`。 |
| **URL インポート** | `remoteImports.ts`, `remoteCache.ts` | `#import "[https://github.com/](https://github.com/)…"` に対応（GitHub ホスト限定）。ソースを書き換えず仮想 FS の相対パス `https:/host/…` に配置。IndexedDB にキャッシュし、プロジェクト・ZIP・GitHub push には含めない。 |
| **エディタ画面** | `src/routes/editor/[id]/+page.svelte` | 薄いグルー層。実体は `editor/projectSession.svelte.ts`（`$state.raw` によるイミュータブル管理・デバウンス自動保存・`flush()`・`changeGeneration`）と `editor/githubSync.svelte.ts`。補完は `editor/completion.ts`（ソース関数は1度だけ生成）、検索は `editor/projectSearch.ts`。 |
| **スライド** | `src/lib/slideParser.ts`, `components/SlideShow.svelte` | `serializeSlides(parseSlides(src)) === src` を常に保証。構造編集後は `normalizeDeck()` を呼ぶ。フルスクリーン表示は `PreviewPane` と `/v/[slug]` で共有。 |
| **パス・フォルダ** | `src/lib/paths.ts`, `client/folderPaths.ts`, `client/projectFolders.svelte.ts` | パス検証は `normalizeProjectPath` に集約。プロジェクト内フォルダ（`Project.folders`）と、プロジェクト一覧フォルダ（`Project.projectFolder`、空フォルダと開閉状態は localStorage）は別管理。 |
| **入出力・フォント** | `client/projectZip.ts`, `client/projectIO.ts`, `userFonts.ts`, `fontCatalog.ts` | ZIP は `fflate`（`publishedArtifact` は除外、`projectFolder` は全エクスポート時のみ）。ユーザーフォントはデフォルトでローカル完結（オプトイン同期時のみ R2 へ）。新規プロジェクトは `buildFontPreamble` でフォント設定のみ付与（設定は `client/preferences.svelte.ts` / D1）。 |
| **Service Worker** | `src/service-worker/index.ts` | ビルド成果物・`/`・エディタシェル・WASM・フォント等をキャッシュ（`skipWaiting` なし）。`npm run dev` では無効のため `npm run build && npx wrangler dev` で検証。 |

### デバイス同期（ログイン時のみ）

- **対象**: `project:<id>`, `template:<path>`, `folders`（`sync/keys.ts`）。
- **競合解決**: 更新時刻が新しい方が勝つ（プロジェクトは `max(updatedAt, movedAt)`）。純粋判定は `sync/plan.ts`、フォーマットは `sync/codec.ts`、実行は `client/sync.svelte.ts`。
- **削除と排他**: 変更は `sync/changes.ts` 経由で通知（`putSynced*` / `removeSynced*` は通知しない）。エディタ開中時は Web Lock（`sync.hold`）で上書きを防止。
- **サーバー側**: D1 `sync_items` + R2 `sync/{userId}/…`。Worker はペイロードをパースせずバイト列のまま保存し、古いタイムスタンプの書き込みは `409` で拒否。

### サーバー（Cloudflare Worker）

- **バインディング**: `import { env } from 'cloudflare:workers'` で `DB`（D1）と `BUCKET`（R2）を参照。D1 クエリは `src/lib/server/db/` にドメイン別配置。スキーマ変更は `migrations/` に連番ファイルを追加。
- **認証モデル**: **未ログインは完全ローカル**（匿名サーバーユーザーなし）。`src/hooks.server.ts` でセッション（`__Host-typlanets_session` / SHA-256 ハッシュを D1 に保存）を解決し、**`PUBLIC_API_RULES` 外の `/api/**` は一律 401** を返す（公開 API 追加時は明示登録が必要）。クロスオリジン変更拒否とセキュリティヘッダも hooks で付与。
- **OAuth**: `api/auth/github/*` で state + PKCE、ログイン時セッションローテーション。`logout` は現ブラウザのみ、`disconnect` は GitHub 認可取消＋トークン・全セッション削除。
- **GitHub 連携**: インポートは tarball を Worker 経由でストリーム（1 サブリクエスト）しブラウザで展開。プッシュはテキストを tree API にインライン化し、SHA 差分のあるバイナリのみアップロード（最大 35 件/push）。
- **公開アーティファクト**: クライアントが生成した SVG（＋任意 PDF）を `POST /api/artifacts` で送信し、D1 `published_artifacts` + R2 `published/{id}/` に保存。`/v/[slug]` で `<img>` 表示（SVG はスクリプト禁止 CSP 付きで配信）。

## 自動タスクルーティング（Gemini との役割分担）

ユーザー指示を受けたらタスク規模を判定し、以下に従って振り分ける。

### 1. Gemini（Antigravity）と壁打ちしてから実装するタスク
以下に該当する場合、**コードを書く前に** `.claude/skills/gemini-architect/SKILL.md` に従って Gemini と設計合意し、`docs/ai/PLAN.md` を作成する。
- 新機能追加、API・DB スキーマ・データ構造の変更
- 3 ファイル以上にまたがるリファクタリングや設計変更
- 技術選定、アーキテクチャ比較、仕様整理
- ユーザーから「設計して」「計画を立てて」「Gemini と相談して」と明示された場合

### 2. Claude Code が直接実装するタスク
- 1〜2 ファイル内の明確なバグ修正、タイポ修正、スタイル微調整
- テストコード追加、コメント・ドキュメントの軽微な更新
- 確定済みの `docs/ai/PLAN.md` に基づく実装の継続

### 実装時の規律
- `docs/ai/PLAN.md` がある場合は必ずその仕様に従う。実装中に設計変更が必要になった場合は独断で変えず、再度 Gemini と相談するかユーザーに確認する。