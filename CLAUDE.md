# CLAUDE.md

本リポジトリにおける Claude Code の開発ガイドライン。

## 概要

**typlanets** は macOS（第一）/ Windows（第二）向けの、ローカルで動く Typst エディタ。
- **構成**: Tauri v2（Rust）＋ SvelteKit 3（Svelte 5 / runes 強制、`adapter-static` の SPA）。
- **実行モデル**: Typst のコンパイルは Rust の in-process エンジン（`typst` 0.15 系）。プロジェクトは実フォルダ（既定 `~/Documents/Typlanets`）。サーバー・ログイン・同期は無い。
- **言語規約**: コードコメントおよび UI 文字列は**日本語**で記述する。
- 設計の根拠と進捗は `docs/ai/PLAN.md`（元になった議論は `docs/ai/chats/`）。

## コマンド

```sh
npm run check        # svelte-kit sync + svelte-check（0 errors / 0 warnings を維持）
npm test             # Vitest（src/**/*.test.ts）
npm run app:dev      # tauri dev（Rust のビルドを含む）
npm run app:build    # 配布用ビルド
(cd src-tauri && cargo test)   # Rust の単体テスト
npx tauri build --debug --bundles app   # 動作確認用の .app（src-tauri/target/debug/bundle/macos/）
```

`cargo` が見つからないときは `export PATH="$HOME/.cargo/bin:$PATH"`。

## 必須規約（ハマりやすい点）

- **インポートパス**: `$lib` ではなく package.json の `#lib/...` を使う。拡張子付きの正確なファイル指定が必須（例: `#lib/paths.ts`）。`./` は同ディレクトリのみ、`../` は禁止。
- **Typst 出力の描画**: `{@html}` 禁止。SVG にはグローバル CSS が含まれるため Shadow DOM の `src/lib/editor/SvgView.svelte` 経由で描画する。
- **ダイアログ・通知**: `window.alert/confirm/prompt` 禁止。`dialogs`（`#lib/ui/dialogs.svelte.ts`）と `toast`（`#lib/ui/toast.svelte.ts`）を使う。
- **UI・i18n**: プリミティブは `src/lib/ui/`、色・サイズは `src/app.css` の CSS トークン。UI 文字列は日本語をソースとし、`src/lib/ui/i18n.en.ts` で英訳する（`i18n.test.ts` が静的キーの漏れを検出）。
- **パス**: IPC では常に POSIX 形式（`/`）の相対パス。検証は `normalizeProjectPath`（フロント）と `safe_join`（Rust、`..` と絶対パスを拒否）。
- **外部コマンド**: `git` は引数を配列で渡し、シェルを介さない。パスの前には `--` を置く（`src-tauri/src/git.rs`）。
- **新しい依存**: 理由と代替を明記する（`docs/ai/PLAN.md` の表）。

## アーキテクチャ

### Rust（`src-tauri/src/`）
| ファイル | 役割 |
|---|---|
| `engine.rs` | `ProjectWorld`（プロジェクトごとにキャッシュ）。未保存テキストの overlay → 追加バイナリ → ディスクの順に解決。コンパイル（SVG/PDF）、診断（1 始まり・UTF-16 列）、スライド目印の query、typst-ide（補完・ホバー・定義・双方向ジャンプ）。IPAex フォントを同梱。 |
| `commands.rs` | コンパイル・IDE 系の Tauri コマンド。 |
| `fs.rs` | ワークスペースの読み書き（原子的書き込み）、ツリー列挙、ごみ箱、AppData の JSON ストア（`store_get/set`）。 |
| `watcher.rs` | 外部変更の監視（400ms デバウンス、ウィンドウ単位）→ `workspace-changed`。 |
| `git.rs` | システム `git` の呼び出し（status/init/commit/diff/pull/push）。 |
| `menu.rs` / `launch.rs` / `present.rs` | ネイティブメニュー、「このアプリで開く」・引数起動、発表者ビュー（別ウィンドウ 2 枚とセッション）。 |

### フロント
| 領域 | パス | 要点 |
|---|---|---|
| **保存** | `src/lib/storage/fsRepo.ts` | プロジェクト = 実フォルダ。メタデータ（id・名前・entryFile・mode 等）は AppData の JSON（毎回読み直す。複数ウィンドウ対策）。テキストはメモリに全件、バイナリはメタ情報のみで必要時に読む。保存先は設定画面で変更可。削除はアプリが作ったフォルダだけごみ箱へ。 |
| **コンパイラ** | `src/lib/compiler.ts` | 直列キュー。プレビューは最新優先、PDF は間引かない。スライド用紙サイズはラッパー `__typlanets_entry__.typ` で適用。 |
| **エディタ画面** | `src/routes/editor/[id]/+page.svelte` | 薄いグルー層。実体は `editor/projectSession.svelte.ts`（保存・外部変更の取り込み・`flush()`）。IDE は `editor/ide.ts`、Git は `editor/GitPanel.svelte`。 |
| **スライド** | `src/lib/slideParser.ts` | `serializeSlides(parseSlides(src)) === src` を常に保証。構造編集後は `normalizeDeck()`。 |
| **URL インポート** | `remoteImports.ts`, `remoteCache.ts` | GitHub ホストの `#import "https://…"` を仮想パスに配置。プロジェクトには含めない。 |

### リリース
署名・自動更新の手順は `docs/ai/RELEASE.md`。秘密鍵はリポジトリに入れない。

### 動作確認の注意
- 画面の確認は `.app` を作って起動する（`tauri dev` のバイナリは computer-use から見つからない）。
- `~/Documents` は TCC によりシェルから読めないことがある。テスト用プロジェクトはスクラッチパッドに作る。
