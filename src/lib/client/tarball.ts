import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * GitHub の tarball（tar.gz）をブラウザ内で展開する最小限の実装。
 * ustar 形式、pax 拡張ヘッダ（path=）、GNU longname（'L'）に対応する。
 */

export interface TarEntry {
  path: string;
  data: Uint8Array;
}

export interface ExtractOptions {
  /** 先頭のディレクトリ（GitHub の "owner-repo-sha/"）を取り除く */
  stripFirstComponent?: boolean;
  /** このサブパス配下だけを取り出し、パスはそこからの相対にする */
  subpath?: string;
  maxFiles?: number;
  maxTotalBytes?: number;
}

export class TarballLimitError extends Error {}

const BLOCK = 512;
const decoder = new TextDecoder();

function readString(buf: Uint8Array, offset: number, length: number): string {
  let end = offset;
  const limit = offset + length;
  while (end < limit && buf[end] !== 0) end += 1;
  return decoder.decode(buf.subarray(offset, end));
}

function readOctal(buf: Uint8Array, offset: number, length: number): number {
  const text = readString(buf, offset, length).trim();
  return text ? Number.parseInt(text, 8) : 0;
}

function isZeroBlock(buf: Uint8Array, offset: number): boolean {
  for (let i = offset; i < offset + BLOCK; i += 1) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

function parsePax(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const text = decoder.decode(data);
  let pos = 0;
  while (pos < text.length) {
    const space = text.indexOf(' ', pos);
    if (space === -1) break;
    const len = Number.parseInt(text.slice(pos, space), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(space + 1, pos + len - 1); // 末尾の改行を除く
    const eq = record.indexOf('=');
    if (eq !== -1) out[record.slice(0, eq)] = record.slice(eq + 1);
    pos += len;
  }
  return out;
}

/** 非圧縮 tar を解析する */
export function parseTar(buf: Uint8Array, options: ExtractOptions = {}): TarEntry[] {
  const entries: TarEntry[] = [];
  const subpath = (options.subpath ?? '').replace(/^\/+|\/+$/g, '');
  const prefix = subpath ? `${subpath}/` : '';
  const maxFiles = options.maxFiles ?? Infinity;
  const maxTotal = options.maxTotalBytes ?? Infinity;
  let total = 0;
  let pendingPath: string | null = null;
  let offset = 0;

  while (offset + BLOCK <= buf.length) {
    if (isZeroBlock(buf, offset)) break;

    const name = readString(buf, offset, 100);
    const size = readOctal(buf, offset + 124, 12);
    const type = String.fromCharCode(buf[offset + 156] || 0x30);
    const magic = readString(buf, offset + 257, 6);
    const ustarPrefix = magic.startsWith('ustar') ? readString(buf, offset + 345, 155) : '';
    const dataStart = offset + BLOCK;
    if (!Number.isInteger(size) || size < 0 || dataStart + size > buf.length) {
      throw new Error(t('アーカイブが壊れています。'));
    }
    const data = buf.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'x') {
      pendingPath = parsePax(data).path ?? pendingPath;
      continue;
    }
    if (type === 'L') {
      pendingPath = readString(data, 0, data.length);
      continue;
    }
    if (type === 'g') continue; // グローバル pax ヘッダ（GitHub はコミット SHA を入れる）

    let path = pendingPath ?? (ustarPrefix ? `${ustarPrefix}/${name}` : name);
    pendingPath = null;

    // 通常ファイル（'0' または旧形式の '\0'）のみ取り出す
    if (type !== '0' && type !== '\0') continue;

    if (options.stripFirstComponent) {
      const slash = path.indexOf('/');
      if (slash === -1) continue;
      path = path.slice(slash + 1);
    }
    if (prefix) {
      if (!path.startsWith(prefix)) continue;
      path = path.slice(prefix.length);
    }
    if (!path) continue;

    total += size;
    if (entries.length + 1 > maxFiles) {
      throw new TarballLimitError(t`ファイル数が上限（${maxFiles} 件）を超えています。サブフォルダを指定してください。`);
    }
    if (total > maxTotal) {
      throw new TarballLimitError(
        t`合計サイズが上限（${Math.round(maxTotal / 1024 / 1024)} MB）を超えています。サブフォルダを指定してください。`
      );
    }
    entries.push({ path, data: data.slice() });
  }

  return entries;
}

/** 展開後の大きさの上限。圧縮率の高いアーカイブでメモリを使い切らないようにする */
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

/** gzip 圧縮されたストリームを展開して tar として解析する */
export async function extractTarGz(
  stream: ReadableStream<Uint8Array>,
  options: ExtractOptions = {},
  maxUnpackedBytes = MAX_UNPACKED_BYTES
): Promise<TarEntry[]> {
  let unpacked = 0;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      unpacked += chunk.byteLength;
      if (unpacked > maxUnpackedBytes) {
        controller.error(new TarballLimitError(t('展開後のサイズが大きすぎます。')));
        return;
      }
      controller.enqueue(chunk);
    }
  });
  const decompressed = stream
    .pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
    .pipeThrough(limiter);
  const buf = new Uint8Array(await new Response(decompressed).arrayBuffer());
  return parseTar(buf, options);
}
