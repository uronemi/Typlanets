# Typlanets

[English](README.md) | **日本語**

**Typlanets** は、[Typst](https://typst.app/) の文書やスライドをブラウザだけで作成できる Web アプリです。インストールやアカウント登録は不要で、すぐに使い始められます。

> 🌐 **https://typlanets.uronemi.workers.dev/**

## 使い方

1. サイトを開き、プロジェクト（文書またはスライド）を作成します。`.typ` ファイル・フォルダ・zip・GitHub リポジトリからの取り込みにも対応しています。
2. 左側のエディタで Typst を書くと、右側のプレビューが自動で更新されます。
3. 完成した文書は PDF としてダウンロードできるほか、サインインすれば閲覧専用リンクで公開することもできます。

プロジェクトはブラウザに自動保存されます。端末間の同期・GitHub への Push・共有機能を使いたいときだけ、GitHub でサインインしてください。

## 主な機能

- **文書とスライド** — PDF 文書の作成に加え、カード形式でスライドを編集し、全画面でプレゼンできます（エディタ・共有リンクの両方に対応）。
- **ライブプレビュー** — 差分コンパイルによるプレビューと、エディタ上でのエラー表示に対応しています。
- **オフライン対応** — 一度開けば、オフライン環境でも編集・コンパイルできます。PWA としてインストールすることも可能です。
- **日本語組版** — 欧文・和文・数式ごとに既定フォントを指定できます。独自のフォントも追加でき、同期をオンにしない限りブラウザの外へ送信されることはありません。
- **エディタ補助** — Typst の関数に加え、プロジェクト内のファイルパス（`#image("…")` など）や別ファイルのラベルを補完します。プロジェクト全体の検索・置換（Ctrl/Cmd + Shift + F。正規表現・単語単位・大文字／小文字の区別に対応）や、フォルダ管理ができるファイルツリーも備えています。
- **Typst パッケージ** — `@preview` パッケージをそのまま利用できます。
- **バックアップ** — プロジェクト単位、または全データをまとめて zip で書き出し・読み込みできます。
- **端末間の同期**（サインイン時）— プロジェクト・共通テンプレート・フォルダを自動で同期します。複数端末で別々に編集した場合は、新しい変更が優先されます（上限：1 項目あたり 25 MB、合計 300 MB）。
- **GitHub 連携**（サインイン時）— リポジトリのインポート、プロジェクトとの紐づけ、手動／自動 Push に対応しています。
- **公開**（サインイン時）— コンパイル結果（任意で PDF も含む）を閲覧専用リンクとして共有できます（1 ユーザーあたり 50 件まで）。
- **表示設定** — 日本語／英語 UI の切り替え、ライト／ダークテーマに対応しています。

## データの扱い

- **未ログイン時**: すべてのデータはブラウザ内（IndexedDB）に保存され、コンパイルもブラウザ内で完結します。文書の内容がサーバーに送信されることはありません。ただし、ブラウザのサイトデータを消去するとプロジェクトも失われるため、適宜 zip でバックアップしてください。
- **GitHub サインイン時**: 同期・公開・GitHub への Push／インポートなど、利用した機能に必要なデータのみがサーバーに送信されます。追加したフォントは、フォント同期を明示的にオンにしない限りブラウザ内にとどまります。「ログアウト」はこのブラウザのセッションのみを終了し、「連携解除」は GitHub の認可を取り消したうえで、保存済みトークンとすべてのセッションを削除します。
- Typst パッケージや一部のフォントは、使用時に取得されます。

## 開発者向け

SvelteKit（Svelte 5）で構築し、Cloudflare Workers（D1 / R2）上で動作させています。Typst のコンパイルは typst.ts（WASM）を用いてブラウザ内で行い、Worker は認証、GitHub 連携、フォントやパッケージのプロキシ、公開ページの配信のみを担当します。コードの詳細は [CLAUDE.md](CLAUDE.md) を参照してください。

### ディレクトリ構成（`src/lib/`）

- `client/` — ブラウザ専用ロジック（API クライアント・同期・zip）
- `server/` — Worker 専用コード（D1/R2・GitHub・認証）
- `storage/` — IndexedDB リポジトリ
- `sync/` — 同期の判定とコーデック（純粋関数）
- `editor/` — エディタ画面のコンポーネントと状態
- `home/` — プロジェクト一覧のダイアログ
- `components/` — 共通コンポーネント
- `ui/` — UI 部品と i18n

※ `client/` と `server/` は互いに import しません。import には `#lib/...` を使用します（詳細は [CLAUDE.md](CLAUDE.md) を参照）。

### ローカル開発

```sh
npm install
cp .dev.vars.example .dev.vars   # 任意。サインイン関連の機能を試す場合のみ
npx wrangler d1 migrations apply typlanets-db --local
npm run dev
```

`.dev.vars` には、`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`（[GitHub OAuth App](https://github.com/settings/developers) の値。コールバック URL は `http://localhost:5173/api/auth/github/callback`）と、`TOKEN_ENCRYPTION_KEY`（`openssl rand -base64 32` で生成）を設定します。設定しない場合でも、ローカル専用として動作します。

```sh
npm run check   # 型チェック（svelte-check）
npm test        # ユニットテスト（Vitest）
npm run build   # 本番ビルド（Service Worker の動作確認は `npx wrangler dev`）
```

### 自分の環境へのデプロイ

1. リソースを作成します（`npx wrangler d1 create typlanets-db`、`npx wrangler r2 bucket create typlanets-assets`）。
2. 作成された D1 の ID を `wrangler.jsonc` の `database_id`（初期状態はプレースホルダ）に設定します。
3. `npx wrangler secret put` で 3 つのシークレットを登録し、OAuth のコールバック URL を `https://<ドメイン>/api/auth/github/callback` に設定します。
4. 以下のコマンドでマイグレーションとデプロイを実行します。

```sh
npx wrangler d1 migrations apply typlanets-db --remote && npm run build && npx wrangler deploy
```

※ 本コードは Cloudflare Workers の Free プラン（1 リクエストあたりサブリクエスト 50 回・CPU 時間約 10 ms）を前提に設計しています。

### メンテナンス

- `@myriaddreamin/typst-ts-*` を更新した場合：`npm run wasm` を実行（コンパイラの WASM は静的アセット上限の 25 MiB を超えるため gzip で配信）
- 依存関係を変更した場合：`npm run notices` を実行
- スキーマを変更する場合：`migrations/` に連番のファイルを追加

## ライセンス

ソースコードは [MIT No Attribution (MIT-0)](LICENSE) ライセンスで公開しています。同梱または取得するアセットについては、それぞれのライセンスに従います（詳細は [`static/third-party-notices.txt`](static/third-party-notices.txt) を参照）。

- `static/wasm/` — typst.ts / Typst（Apache License 2.0）。コンパイラには Libertinus Serif・New Computer Modern・DejaVu Sans Mono が組み込まれています。
- `static/fonts/` — IPAex フォント（[IPA Font License Agreement v1.0](static/fonts/IPA_Font_License_Agreement_v1.0.txt)）。
- 使用時に取得 — BIZ UDP ゴシック／明朝、STIX Two Math、IBM Plex Mono（SIL Open Font License 1.1）。

Typlanets は非公式プロジェクトであり、Typst GmbH とは一切関係ありません。