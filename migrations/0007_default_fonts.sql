-- 新規プロジェクトの既定フォントを、英文・和文・数式の 3 つに分ける。
-- default_fonts は JSON（{"latin": string|null, "ja": string|null, "math": string|null}、null は「指定しない」）。
-- NULL のときは初期値（英文・数式は指定しない、和文は IPAexMincho）を使う。
-- 旧列 default_font_family は公開直後で利用者がいないため、移行せずに削除する。
ALTER TABLE user_settings ADD COLUMN default_fonts TEXT;
ALTER TABLE user_settings DROP COLUMN default_font_family;
