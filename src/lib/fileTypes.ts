/** テキストとして扱う拡張子（それ以外はバイナリ） */
export const TEXT_FILE_EXTENSIONS = new Set([
  '.typ',
  '.txt',
  '.md',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.csv',
  '.bib',
  '.svg',
  '.xml',
  '.css',
  '.js',
  '.ts',
  '.tsv',
  '.csl'
]);

const BINARY_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.ttc': 'font/collection',
  '.otc': 'font/collection',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

export function fileExtension(path: string): string {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  return dot > slash + 1 ? path.slice(dot).toLowerCase() : '';
}

export function isTextPath(path: string): boolean {
  return TEXT_FILE_EXTENSIONS.has(fileExtension(path));
}

export function mimeTypeOf(path: string): string {
  return BINARY_MIME_MAP[fileExtension(path)] ?? 'application/octet-stream';
}

export function isImagePath(path: string): boolean {
  return mimeTypeOf(path).startsWith('image/') || fileExtension(path) === '.svg';
}
