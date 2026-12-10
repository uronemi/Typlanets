-- 手持ちフォントの分類（latin / ja / math）
ALTER TABLE user_resident_fonts ADD COLUMN category TEXT NOT NULL DEFAULT 'latin';
