# Typlanets

[English](README.md) | **日本語**

**Typlanets** は、[Typst](https://typst.app/) の文書やスライドをブラウザだけで書ける Web アプリです。インストールは不要で、アカウント登録なしで使い始められます。

> 🌐 **https://typlanets.uronemi.workers.dev/**

## 使い方

1. サイトを開き、プロジェクト（文書またはスライド）を作成します。`.typ` ファイル・フォルダ・zip・GitHub リポジトリからの取り込みもできます。
2. 左側で Typst を書くと、右側のプレビューが更新されます。
3. PDF をダウンロードできます。サインインすると、閲覧専用リンクとして公開することもできます。

プロジェクトはブラウザに自動保存されます。同期・GitHub への Push・共有を使いたいときだけ、GitHub でサインインしてください。

## 主な機能

- **文書とスライド** — PDF 文書のほか、カード形式でスライドを編集し、全画面でプレゼンできます（エディタと共有リンクの両方）。
- **ライブプレビュー** — 差分コンパイルと、エディタ上でのエラー表示。
- **オフライン対応** — 一度開けば、通信がなくても編集・コンパイルできます。PWA としてインストールも可能です。
- **日本語組版** — 英文・和文・数式ごとに既定フォントを指定できます。独自のフォントも追加でき、同期をオンにしない限りブラウザの外へは出ません。
- **エディタ補助** — Typst の関数に加え、プロジェクト内のファイルパス（`#image("…")` など）と他ファイルのラベルを補完。プロジェクト全体の検索・置換（Ctrl/Cmd + Shift + F、正規表現・単語単位・大文字小文字の区別に対応）、フォルダ付きファイルツリー。
- **Typst パッケージ** — `@preview` パッケージをそのまま利用できます。
- **バックアップ** — プロジェクト単位、またはすべてをまとめて zip で書き出し・読み込み。
- **端末間の同期**（サインイン時）— プロジェクト・共通テンプレート・フォルダを自動同期。別々に編集した場合は新しい方が優先されます。上限は 1 項目 25 MB、合計 300 MB。
- **GitHub 連携**（サインイン時）— リポジトリのインポート、プロジェクトとの紐づけ、手動／自動 Push。
- **公開**（サインイン時）— コンパイル結果（任意で PDF も）を閲覧専用リンクで共有。1 ユーザーあたり 50 件まで。
- **日本語／英語 UI**、ライト／ダークテーマ。

## データの扱い

- **未ログイン**: すべてブラウザ内（IndexedDB）に保存され、コンパイルもブラウザ内で行います。文書の内容がサーバに送られることはありません。サイトデータを消去するとプロジェクトも消えるので、zip でバックアップしてください。
- **GitHub でサインイン**: 同期・公開・GitHub への Push／インポートなど、使った機能に必要なデータだけがサーバに送られます。追加したフォントは、フォント同期を明示的にオンにしない限りブラウザ内にとどまります。「ログアウト」はこのブラウザのセッションを終了し、「連携解除」は GitHub の認可の取り消し・保存済みトークンとすべてのセッションの削除を行います。
- Typst パッケージや一部のフォントは、使用時に取得されます。

## 開発者向け

SvelteKit（Svelte 5）を Cloudflare Workers（D1 / R2）で動かしています。Typst のコンパイルは typst.ts（WASM）でブラウザ内で行い、Worker は認証・GitHub 連携・フォント・パッケージのプロキシ・公開ページの配信だけを担当します。コードの案内は [CLAUDE.md](CLAUDE.md) を参照してください。

コードの配置（`src/lib/`）: `client/` ブラウザ専用ロジック（API クライアント・同期・zip）、`server/` Worker 専用コード（D1/R2・GitHub・認証）、`storage/` IndexedDB リポジトリ、`sync/` 同期の判定とコーデック（純粋関数）、`editor/` エディタ画面のコンポーネントと状態、`home/` プロジェクト一覧のダイアログ、`components/` 共通コンポーネント、`ui/` UI 部品と i18n。`client/` と `server/` は互いに import しません。import は `#lib/...` で書きます（詳細は CLAUDE.md）。

```sh
npm install
cp .dev.vars.example .dev.vars   # 任意。サインイン関連の機能を試すときだけ
npx wrangler d1 migrations apply typlanets-db --local
npm run dev
```

`.dev.vars` には `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`（[GitHub OAuth App](https://github.com/settings/developers) の値。コールバック URL は `http://localhost:5173/api/auth/github/callback`）と `TOKEN_ENCRYPTION_KEY`（`openssl rand -base64 32`）を設定します。なくてもローカル専用として動作します。

```sh
npm run check   # 型チェック（svelte-check）
npm test        # ユニットテスト（Vitest）
npm run build   # 本番ビルド（service worker の確認は `npx wrangler dev`）
```

**自分の環境へのデプロイ**: リソースを作成し（`npx wrangler d1 create typlanets-db`、`npx wrangler r2 bucket create typlanets-assets`）、D1 の ID を `wrangler.jsonc` の `database_id`（ここではプレースホルダ）に設定し、`npx wrangler secret put` で 3 つのシークレットを登録し、OAuth のコールバック URL を `https://<ドメイン>/api/auth/github/callback` にしたうえで、`npx wrangler d1 migrations apply typlanets-db --remote && npm run build && npx wrangler deploy` を実行します。コードは Workers の Free プラン（1 リクエストあたりサブリクエスト 50 回・CPU 約 10 ms）を前提にしています。

メンテナンス: `@myriaddreamin/typst-ts-*` を更新したら `npm run wasm`（コンパイラの WASM は静的アセット上限 25 MiB を超えるため gzip で配信）、依存を変更したら `npm run notices`、スキーマ変更は `migrations/` に連番のファイルを追加します。

## ライセンス

ソースコードは [MIT No Attribution (MIT-0)](LICENSE) です。同梱・取得するアセットはそれぞれのライセンスに従います（[`static/third-party-notices.txt`](static/third-party-notices.txt)）。

- `static/wasm/` — typst.ts / Typst（Apache License 2.0）。コンパイラには Libertinus Serif・New Computer Modern・DejaVu Sans Mono が組み込まれています。
- `static/fonts/` — IPAex フォント（[IPA Font License Agreement v1.0](static/fonts/IPA_Font_License_Agreement_v1.0.txt)）。
- 使用時に取得 — BIZ UDP ゴシック／明朝、STIX Two Math、IBM Plex Mono（SIL Open Font License 1.1）。

Typlanets は非公式のプロジェクトで、Typst GmbH とは関係ありません。
