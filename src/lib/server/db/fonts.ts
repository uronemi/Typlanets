import { env } from 'cloudflare:workers';

export interface ResidentFontInfo {
	id: string;
	userId: string;
	sourceType: 'catalog' | 'upload';
	catalogId: string | null;
	catalogVersion: string | null;
	familyName: string;
	displayLabel: string;
	fileName: string | null;
	r2Key: string | null;
	byteSize: number;
	createdAt: string;
}

interface ResidentFontRow {
	id: string;
	user_id: string;
	source_type: string;
	catalog_id: string | null;
	catalog_version: string | null;
	family_name: string;
	display_label: string;
	file_name: string | null;
	r2_key: string | null;
	byte_size: number;
	created_at: string;
}

function mapResidentFontRow(row: ResidentFontRow): ResidentFontInfo {
	return {
		id: row.id,
		userId: row.user_id,
		sourceType: row.source_type === 'upload' ? 'upload' : 'catalog',
		catalogId: row.catalog_id,
		catalogVersion: row.catalog_version,
		familyName: row.family_name,
		displayLabel: row.display_label,
		fileName: row.file_name,
		r2Key: row.r2_key,
		byteSize: row.byte_size,
		createdAt: row.created_at
	};
}

export async function listUserResidentFonts(userId: string): Promise<ResidentFontInfo[]> {
	const res = await env.DB.prepare(
		`SELECT * FROM user_resident_fonts WHERE user_id = ? ORDER BY created_at ASC`
	)
		.bind(userId)
		.all<ResidentFontRow>();

	return (res.results ?? []).map(mapResidentFontRow);
}

export async function getUserResidentFontById(
	userId: string,
	id: string
): Promise<ResidentFontInfo | null> {
	const row = await env.DB.prepare(
		`SELECT * FROM user_resident_fonts WHERE id = ? AND user_id = ?`
	)
		.bind(id, userId)
		.first<ResidentFontRow>();

	return row ? mapResidentFontRow(row) : null;
}

export async function getUserUploadedFontTotalBytes(userId: string): Promise<number> {
	const row = await env.DB.prepare(
		`SELECT COALESCE(SUM(byte_size), 0) AS total
     FROM user_resident_fonts
     WHERE user_id = ? AND source_type = 'upload'`
	)
		.bind(userId)
		.first<{ total: number }>();

	return Number(row?.total ?? 0);
}

export async function upsertCatalogResidentFont(params: {
	userId: string;
	catalogId: string;
	catalogVersion: string;
	familyName: string;
	displayLabel: string;
}): Promise<ResidentFontInfo> {
	const existing = await env.DB.prepare(
		`SELECT * FROM user_resident_fonts
     WHERE user_id = ? AND source_type = 'catalog' AND catalog_id = ?`
	)
		.bind(params.userId, params.catalogId)
		.first<ResidentFontRow>();

	if (existing) {
		return mapResidentFontRow(existing);
	}

	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO user_resident_fonts (
      id, user_id, source_type, catalog_id, catalog_version,
      family_name, display_label, file_name, r2_key, byte_size, created_at
    ) VALUES (?, ?, 'catalog', ?, ?, ?, ?, NULL, NULL, 0, ?)`
	)
		.bind(
			id,
			params.userId,
			params.catalogId,
			params.catalogVersion,
			params.familyName,
			params.displayLabel,
			now
		)
		.run();

	const created = await getUserResidentFontById(params.userId, id);
	if (!created) throw new Error('常駐フォントの登録に失敗しました。');
	return created;
}

export async function insertUploadedResidentFont(params: {
	id: string;
	userId: string;
	familyName: string;
	displayLabel: string;
	fileName: string;
	r2Key: string;
	byteSize: number;
}): Promise<ResidentFontInfo> {
	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO user_resident_fonts (
      id, user_id, source_type, catalog_id, catalog_version,
      family_name, display_label, file_name, r2_key, byte_size, created_at
    ) VALUES (?, ?, 'upload', NULL, NULL, ?, ?, ?, ?, ?, ?)`
	)
		.bind(
			params.id,
			params.userId,
			params.familyName,
			params.displayLabel,
			params.fileName,
			params.r2Key,
			params.byteSize,
			now
		)
		.run();

	const created = await getUserResidentFontById(params.userId, params.id);
	if (!created) throw new Error('アップロードフォントの登録に失敗しました。');
	return created;
}

export async function deleteUserResidentFont(
	userId: string,
	id: string
): Promise<ResidentFontInfo | null> {
	const target = await getUserResidentFontById(userId, id);
	if (!target) return null;

	await env.DB.prepare(`DELETE FROM user_resident_fonts WHERE id = ? AND user_id = ?`)
		.bind(id, userId)
		.run();

	return target;
}
