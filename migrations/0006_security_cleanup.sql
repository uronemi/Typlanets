-- migrations/0006_security_cleanup.sql
-- 未ログイン訪問者が共有していた 'local-user' を廃止し、関連データを削除する。
-- 注意: published_artifacts の R2 オブジェクト（published/{id}/ 配下）はこの SQL では消えない。
--       適用前に README の手順で対象 ID を控え、R2 から削除すること。

DELETE FROM github_links WHERE user_id = 'local-user';
DELETE FROM github_tokens WHERE user_id = 'local-user';
DELETE FROM user_settings WHERE user_id = 'local-user';
DELETE FROM user_resident_fonts WHERE user_id = 'local-user';
DELETE FROM published_artifacts WHERE user_id = 'local-user';
DELETE FROM sessions WHERE user_id = 'local-user';
DELETE FROM users WHERE id = 'local-user';

-- 未使用テーブル（プロジェクトはブラウザの IndexedDB に保存している）
DROP TABLE IF EXISTS projects;

-- 1 ユーザー・1 リソースにつき紐づけは 1 件（重複があれば最新のみ残す）
DELETE FROM github_links
WHERE rowid NOT IN (
  SELECT MAX(rowid) FROM github_links GROUP BY user_id, resource_id
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_github_links_user_resource
  ON github_links(user_id, resource_id);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- 公開リンクの容量クォータ計算用
ALTER TABLE published_artifacts ADD COLUMN byte_size INTEGER NOT NULL DEFAULT 0;
