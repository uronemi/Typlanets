/**
 * プロジェクト内のファイルパスを正規化する。
 * - 区切りは "/" に統一、先頭・末尾の "/" と "./" は除去、連続する "/" は 1 つにまとめる
 * - ".." や制御文字、Windows で使えない文字を含むパスは不正として null を返す
 */
export function normalizeProjectPath(raw: string): string | null {
  const replaced = raw.trim().replace(/\\/g, '/');
  if (!replaced) return null;
  if (/[\u0000-\u001f<>:"|?*]/.test(replaced)) return null;

  const segments: string[] = [];
  for (const seg of replaced.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return null;
    if (seg.trim() !== seg) return null; // 前後の空白は紛らわしいので禁止
    segments.push(seg);
  }
  if (segments.length === 0) return null;
  return segments.join('/');
}

/** パスの親ディレクトリ（ルート直下なら ''） */
export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

/** パスの末尾要素 */
export function basename(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

/** 既存パスと重ならない名前を作る（"a.typ" → "a 2.typ"） */
export function uniquePath(path: string, exists: (p: string) => boolean): string {
  if (!exists(path)) return path;
  const dir = dirname(path);
  const base = basename(path);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  for (let n = 2; ; n += 1) {
    const candidate = `${dir ? `${dir}/` : ''}${stem} ${n}${ext}`;
    if (!exists(candidate)) return candidate;
  }
}

/** path が dir 自身か、その配下にあるか */
export function isInside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

/** dir 配下（dir 自身を含む）のパスの先頭を from から to に付け替える。配下でなければそのまま */
export function reparent(path: string, from: string, to: string): string {
  return isInside(path, from) ? to + path.slice(from.length) : path;
}

/** パスの祖先フォルダ（"a/b/c.typ" → ["a", "a/b"]） */
export function ancestorDirs(path: string): string[] {
  const parts = path.split('/');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
}
