-- migrations/0005_published_artifacts.sql
CREATE TABLE IF NOT EXISTS published_artifacts (
  id TEXT PRIMARY KEY,                           -- UUID v4
  slug TEXT UNIQUE NOT NULL,                     -- 閲覧用ランダムスラッグ (10文字)
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'slide',            -- 'slide' | 'pdf'
  page_count INTEGER NOT NULL DEFAULT 1,
  allow_pdf_download INTEGER NOT NULL DEFAULT 0, -- 0: 閲覧のみ, 1: PDFダウンロード許可
  r2_prefix TEXT NOT NULL,                       -- 'published/{id}'
  expires_at TEXT,                               -- 有効期限 (ISO 8601, NULL の場合は無期限)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_published_artifacts_user
  ON published_artifacts(user_id);