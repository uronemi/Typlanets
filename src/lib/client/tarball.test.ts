import { describe, expect, it } from 'vitest';
import { extractTarGz, parseTar, TarballLimitError } from './tarball';

const enc = new TextEncoder();

/** テスト用の最小 tar ライター */
function header(name: string, size: number, type: string): Uint8Array {
  const h = new Uint8Array(512);
  h.set(enc.encode(name).subarray(0, 100), 0);
  h.set(enc.encode('0000644\0'), 100);
  h.set(enc.encode(size.toString(8).padStart(11, '0') + '\0'), 124);
  h.set(enc.encode(type), 156);
  h.set(enc.encode('ustar\0'), 257);
  h.set(enc.encode('00'), 263);
  // チェックサム（パーサは検証しないが形式を揃えておく）
  h.set(enc.encode('        '), 148);
  let sum = 0;
  for (const b of h) sum += b;
  h.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return h;
}

function pad(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(data.length / 512) * 512);
  out.set(data);
  return out;
}

function tar(entries: Array<{ name: string; body?: string; type?: string; raw?: Uint8Array }>): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    const data = e.raw ?? enc.encode(e.body ?? '');
    parts.push(header(e.name, data.length, e.type ?? '0'), pad(data));
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let len = body.length + 1;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return `${len}${body}`;
}

const text = (d: Uint8Array) => new TextDecoder().decode(d);

describe('parseTar', () => {
  const archive = tar([
    { name: 'pax_global_header', type: 'g', body: paxRecord('comment', 'abc') },
    { name: 'owner-repo-abc/', type: '5' },
    { name: 'owner-repo-abc/main.typ', body: '= Hello' },
    { name: 'owner-repo-abc/docs/a.typ', body: 'A' },
    { name: 'x', type: 'x', body: paxRecord('path', 'owner-repo-abc/docs/' + 'long'.repeat(40) + '.typ') },
    { name: 'owner-repo-abc/docs/trunc', body: 'L' }
  ]);

  it('strips the top directory and skips non-files', () => {
    const entries = parseTar(archive, { stripFirstComponent: true });
    expect(entries.map((e) => e.path)).toEqual([
      'main.typ',
      'docs/a.typ',
      'docs/' + 'long'.repeat(40) + '.typ'
    ]);
    expect(text(entries[0].data)).toBe('= Hello');
  });

  it('filters by subpath and makes paths relative', () => {
    const entries = parseTar(archive, { stripFirstComponent: true, subpath: 'docs' });
    expect(entries.map((e) => e.path)).toEqual(['a.typ', 'long'.repeat(40) + '.typ']);
  });

  it('enforces the file count limit', () => {
    expect(() => parseTar(archive, { stripFirstComponent: true, maxFiles: 2 })).toThrow(TarballLimitError);
  });

  it('enforces the total size limit', () => {
    expect(() => parseTar(archive, { stripFirstComponent: true, maxTotalBytes: 3 })).toThrow(TarballLimitError);
  });

  it('extracts gzip streams', async () => {
    const gz = new Blob([archive as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'));
    const entries = await extractTarGz(gz, { stripFirstComponent: true });
    expect(entries).toHaveLength(3);
  });
});

describe('展開の上限', () => {
	it('展開後の大きさが上限を超えたら中断する', async () => {
		const stream = new Blob([new Uint8Array(64 * 1024)]).stream().pipeThrough(new CompressionStream('gzip'));
		await expect(extractTarGz(stream, {}, 1024)).rejects.toThrow('展開後のサイズ');
	});
});
