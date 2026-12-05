# Typlanets

ブラウザだけで Typst 文書・スライドを書けるエディタです。コンパイルはすべてブラウザ内（typst.ts / WASM）で行い、プロジェクトはブラウザの IndexedDB に保存されます。GitHub でサインインすると、端末間の同期、リポジトリへの Push、閲覧専用リンクの共有が使えます。

## 主な機能

- **端末間の同期**: サインイン中はプロジェクト・共通テンプレート・一覧のフォルダを自動で同期（別々に編集した場合は新しい方で上書き。1 項目 25 MB、合計 300 MB まで）
- **既定フォント**: 英文・和文・数式ごとに指定（「指定しない」も可）。新規作成時は main.typ にその指定だけが入ります
- **バックアップ**: プロジェクト単位、またはすべてのプロジェクトをまとめて zip で書き出し・読み込み
- **補完**: Typst の関数に加え、プロジェクト内のファイルパス（`#image("…")` など）と他ファイルのラベル（`@…`）
- **検索・置換**: プロジェクト全体を対象に（Ctrl/Cmd + Shift + F）。正規表現・単語単位・大文字小文字の区別に対応
- **スライド**: カード形式での編集と、全画面のプレゼン表示（エディタと共有リンクの両方）
- **オフライン**: 一度開けば、通信がなくても編集・コンパイルできます（PWA としてインストールも可）

## 開発

```sh
npm install
npx wrangler d1 migrations apply typlanets-db --local
npm run dev
```

`.dev.vars` に `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `TOKEN_ENCRYPTION_KEY`（32 バイトを Base64 化した値）を設定してください。

```sh
npm run check   # 型チェック
npm test        # ユニットテスト
npm run build   # 本番ビルド
```

service worker（オフライン対応）は開発サーバでは動きません。確かめるときは `npm run build` のあと `npx wrangler dev` でビルド結果を起動してください。

## デプロイ前チェックリスト

1. `wrangler.jsonc` の `database_id`（現在は `local-dev-db`）を本番の D1 の ID に置き換える
2. シークレットを登録する
   ```sh
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler secret put TOKEN_ENCRYPTION_KEY
   ```
3. GitHub OAuth App のコールバック URL を `https://<ドメイン>/api/auth/github/callback` にする
4. マイグレーションを適用する: `npx wrangler d1 migrations apply typlanets-db --remote`

### 0006 マイグレーションについて（既存環境のみ）

`0006_security_cleanup.sql` は、以前の「未ログイン訪問者が共有していた `local-user`」のデータを削除します。R2 上の公開データは SQL では消えないため、**適用前に**対象を控えて削除してください。

```sh
npx wrangler d1 execute typlanets-db --remote \
  --command "SELECT r2_prefix FROM published_artifacts WHERE user_id = 'local-user'"
# 表示された各 published/{id}/ 配下のオブジェクトを R2 から削除する
```

## typst.ts の更新

`@myriaddreamin/typst-ts-*` を更新したら `npm run wasm` で `static/wasm/` を作り直してください。コンパイラの WASM は Cloudflare Workers の静的アセット上限（25 MiB）を超えるため、gzip 圧縮して配信しています。

## ライセンス

Typlanets のソースコードは [MIT No Attribution (MIT-0)](LICENSE) です。

次のものは、それぞれのライセンスに従います。権利表記は [`static/third-party-notices.txt`](static/third-party-notices.txt) にまとめています（デプロイ後は `/third-party-notices.txt` で閲覧できます）。

- `static/wasm/` — typst.ts / Typst（Apache License 2.0）。コンパイラには Libertinus Serif・New Computer Modern・DejaVu Sans Mono が組み込まれています
- `static/fonts/` — IPAex フォント（[IPA Font License Agreement v1.0](static/fonts/IPA_Font_License_Agreement_v1.0.txt)）
- 使用時に取得する BIZ UDP ゴシック／明朝・STIX Two Math・IBM Plex Mono（SIL Open Font License 1.1）

依存パッケージを更新したら `npm run notices` で権利表記を作り直してください。
