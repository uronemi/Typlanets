-- サインイン中のプロジェクト・共通テンプレート・一覧フォルダの端末間同期。
-- 本体は R2（sync/{user_id}/...）に置き、ここには項目ごとの編集時刻（stamp, ミリ秒）だけを持つ。
-- deleted = 1 は削除の記録（r2_key は NULL）。
CREATE TABLE IF NOT EXISTS sync_items (
  user_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  stamp INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  byte_size INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, item_key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
