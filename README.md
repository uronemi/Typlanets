# Typlanets

ブラウザだけで Typst 文書・スライドを書けるエディタです。コンパイルはすべてブラウザ内（typst.ts / WASM）で行い、プロジェクトはブラウザの IndexedDB に保存されます。GitHub でサインインすると、リポジトリへの Push と閲覧専用リンクの共有が使えます。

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
