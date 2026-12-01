import type { RequestHandler } from './$types';
import { env } from 'cloudflare:workers';
import { findDistributedFontFile } from '../../../../../lib/fontCatalog';

export const GET: RequestHandler = async ({ params }) => {
  const { fontId, fileName } = params;
  const matched = findDistributedFontFile(fontId, fileName);

  if (!matched) {
    return new Response(JSON.stringify({ error: '指定された配布フォントは見つかりません。' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const bucket = env.BUCKET;
  if (!bucket) {
    return new Response(JSON.stringify({ error: 'R2 ストレージ (BUCKET) が設定されていません。' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const { entry, file } = matched;

  try {
    // 1. R2 キャッシュを確認
    const cached = await bucket.get(file.r2Key);
    if (cached) {
      const data = await cached.arrayBuffer();
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': file.contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Cache': 'HIT',
          'X-Font-Family': entry.family
        }
      });
    }

    // 2. 未キャッシュ時は公式配布元（SIL OFL 1.1）から取得して R2 へ保存
    const upstreamRes = await fetch(file.upstreamUrl, {
      headers: {
        'User-Agent': 'typlanets-app'
      }
    });

    if (!upstreamRes.ok) {
      return new Response(
        JSON.stringify({
          error: `上流フォントの取得に失敗しました (HTTP ${upstreamRes.status})`
        }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json' }
        }
      );
    }

    const arrayBuf = await upstreamRes.arrayBuffer();
    if (arrayBuf.byteLength < 1024) {
      return new Response(
        JSON.stringify({ error: '取得したフォントデータが不正です。' }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json' }
        }
      );
    }

    await bucket.put(file.r2Key, arrayBuf, {
      httpMetadata: {
        contentType: file.contentType,
        cacheControl: 'public, max-age=31536000, immutable'
      },
      customMetadata: {
        fontId: entry.id,
        family: entry.family,
        version: entry.version,
        license: entry.licenseName
      }
    });

    return new Response(arrayBuf, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Cache': 'MISS',
        'X-Font-Family': entry.family
      }
    });
  } catch (err) {
    console.error(err);
    return new Response(
      JSON.stringify({ error: 'フォントの配信中にエラーが発生しました。' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      }
    );
  }
};