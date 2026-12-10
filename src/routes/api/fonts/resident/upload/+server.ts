import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { FONT_FILE_RE, fontContentType, readFamilyName } from '#lib/fontName.ts';
import { normalizeFontName, parseFontCategory } from '#lib/fontCatalog.ts';
import { getUserUploadedFontTotalBytes, insertUploadedResidentFont } from '#lib/server/db/fonts.ts';
import type { RequestHandler } from './$types';

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MB

function sanitizeFileName(raw: string): string {
	const base = raw.split(/[/\\]/).pop() ?? 'font.ttf';
	const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
	return cleaned || 'font.ttf';
}

/** TrueType（00 01 00 00 / 'true'）・OpenType CFF（'OTTO'）・TrueType Collection（'ttcf'）のシグネチャ確認 */
function hasFontSignature(bytes: Uint8Array): boolean {
	if (bytes.byteLength < 12) return false;
	const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
	const isTrueType = bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00;
	return isTrueType || tag === 'OTTO' || tag === 'true' || tag === 'ttcf';
}

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) {
		return json({ error: 'ログインが必要です。' }, { status: 401 });
	}

	const formData = await request.formData();
	const file = formData.get('file');
	if (!(file instanceof File)) {
		return json({ error: 'フォントファイルを選択してください。' }, { status: 400 });
	}

	if (!FONT_FILE_RE.test(file.name)) {
		return json({ error: '対応拡張子は .ttf / .otf / .ttc / .otc のみです。' }, { status: 400 });
	}
	if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
		return json({ error: 'ファイルサイズは 15 MB 以内にしてください。' }, { status: 400 });
	}

	const currentTotal = await getUserUploadedFontTotalBytes(locals.user.id);
	if (currentTotal + file.size > MAX_TOTAL_BYTES) {
		return json(
			{ error: '1ユーザーあたりの合計保存容量上限（100 MB）を超えています。' },
			{ status: 400 }
		);
	}

	const bytes = new Uint8Array(await file.arrayBuffer());
	if (!hasFontSignature(bytes)) {
		return json({ error: 'フォントファイルの形式が不正です（TrueType / OpenType のみ対応）。' }, { status: 400 });
	}
	const customFamily = formData.get('familyName');
	const extractedFamily = readFamilyName(bytes, file.name);
	const familyName =
		typeof customFamily === 'string' && customFamily.trim()
			? (normalizeFontName(customFamily) ?? extractedFamily)
			: extractedFamily;

	const fontId = crypto.randomUUID();
	const sanitized = sanitizeFileName(file.name);
	const r2Key = `user-fonts/${locals.user.id}/${fontId}/${sanitized}`;

	await env.BUCKET.put(r2Key, bytes, {
		httpMetadata: {
			contentType: fontContentType(file.name)
		}
	});

	try {
		const font = await insertUploadedResidentFont({
			id: fontId,
			userId: locals.user.id,
			familyName,
			displayLabel: familyName,
			category: parseFontCategory(formData.get('category')),
			fileName: file.name,
			r2Key,
			byteSize: bytes.byteLength
		});
		return json({ ok: true, font });
	} catch (err) {
		await env.BUCKET.delete(r2Key).catch(() => {});
		throw err;
	}
};