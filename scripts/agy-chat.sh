#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <chat_file_path> [extra_instruction]" >&2
  exit 1
fi

CHAT_FILE="$1"
EXTRA_INSTRUCTION="${2:-}"
MODEL="${AGY_MODEL:-gemini-4-carbon-medium}"
TIMESTAMP="$(date '+%Y-%m-%d %H:%M:%S')"

if [ ! -f "$CHAT_FILE" ]; then
  echo "Error: Chat file not found: $CHAT_FILE" >&2
  exit 1
fi

SYSTEM_PROMPT=$(cat <<'EOF'
あなたはシニアソフトウェアアーキテクト（Gemini）です。
現在、実装担当エージェント（Claude Code）と共有Markdownファイル上で設計の壁打ちを行っています。

【厳守ルール】
1. コードファイルの直接編集は一切行わないこと。設計・方針・レビューの回答テキストのみを出力すること。
2. リポジトリの構成や AGENTS.md（存在する場合）を前提に、技術的妥当性・エッジケース・影響範囲を精査すること。
3. 回答は簡潔かつ構造的にまとめ、最後に必ず以下の状態タグのいずれか1つを単独行で出力すること。
   - 議論を継続し、Claude の確認や修正案を求める場合: [STATUS: DISCUSSING] [NEXT: Claude]
   - 設計方針に完全に合意し、PLAN.md 作成・実装へ進めてよい場合: [STATUS: APPROVED] [NEXT: Claude]
   - 仕様の曖昧さや重大なトレードオフがあり、人間の判断が必要な場合: [STATUS: NEEDS_HUMAN]
4. 見出し（## [Gemini] ...）はスクリプト側で自動付与するため、出力の先頭に書かないこと。
EOF
)

CHAT_CONTENT="$(cat "$CHAT_FILE")"

FULL_PROMPT="${SYSTEM_PROMPT}

---
【これまでの議論ログ (${CHAT_FILE})】
${CHAT_CONTENT}
"

if [ -n "$EXTRA_INSTRUCTION" ]; then
  FULL_PROMPT="${FULL_PROMPT}
---
【今回の追加確認事項】
${EXTRA_INSTRUCTION}
"
fi

# Antigravity CLI をヘッドレス実行して応答を取得
RESPONSE="$(agy --model "$MODEL" -p="$FULL_PROMPT")"

if [ -z "$RESPONSE" ]; then
  echo "Error: Empty response from agy." >&2
  exit 1
fi

# チャットファイル末尾に追記し、Claude Code がすぐ読めるよう標準出力にも出す
{
  echo ""
  echo "## [Gemini] (${TIMESTAMP})"
  echo ""
  echo "${RESPONSE}"
  echo ""
  echo "---"
} | tee -a "$CHAT_FILE"