CREATE TABLE IF NOT EXISTS user_resident_fonts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_type TEXT NOT NULL,            -- 'catalog' | 'upload'
  catalog_id TEXT,
  catalog_version TEXT,
  family_name TEXT NOT NULL,
  display_label TEXT NOT NULL,
  file_name TEXT,
  r2_key TEXT,
  byte_size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_resident_fonts_user ON user_resident_fonts(user_id);