/** 追加できるフォントファイルの拡張子（.ttc / .otc は複数の書体をまとめたコレクション） */
export const FONT_FILE_RE = /\.(ttf|otf|ttc|otc)$/i;

export function fontContentType(fileName: string): string {
	if (/\.(ttc|otc)$/i.test(fileName)) return 'font/collection';
	return /\.otf$/i.test(fileName) ? 'font/otf' : 'font/ttf';
}

function decodeNameString(
	view: DataView,
	offset: number,
	length: number,
	platformID: number,
	encodingID: number
): string {
	const slice = new Uint8Array(view.buffer, view.byteOffset + offset, length);
	try {
		if (platformID === 3 || platformID === 0) {
			return new TextDecoder('utf-16be').decode(slice).trim();
		}
		if (platformID === 1 && encodingID === 0) {
			return new TextDecoder('macintosh').decode(slice).trim();
		}
	} catch {}
	return new TextDecoder('utf-8', { fatal: false }).decode(slice).trim();
}

const WEIGHT_SUFFIX_RE =
	/\s+(?:Thin|Extra\s*Light|Ultra\s*Light|Light|Regular|Normal|Medium|Semi\s*Bold|Demi\s*Bold|Bold|Extra\s*Bold|Ultra\s*Bold|Black|Heavy)$/i;

function normalizeTypstFamily(name: string): string {
	const stripped = name.replace(WEIGHT_SUFFIX_RE, '').trim();
	return stripped.length > 0 ? stripped : name;
}

/** 各書体のテーブル一覧の開始位置（コレクションなら書体の数だけ、通常のフォントなら先頭の 1 つ） */
function faceOffsets(view: DataView): number[] {
	if (view.byteLength < 12 || view.getUint32(0, false) !== 0x74746366 /* 'ttcf' */) return [0];
	const count = Math.min(view.getUint32(8, false), Math.floor((view.byteLength - 12) / 4));
	return Array.from({ length: count }, (_, i) => view.getUint32(12 + i * 4, false));
}

/** ファイルに含まれる書体名をすべて返す（重複なし・1 つ以上） */
export function readFamilyNames(bytes: Uint8Array, fallbackFileName: string): string[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const names = faceOffsets(view).flatMap((offset) => readFaceFamily(bytes, view, offset) ?? []);
	// "." で始まる名前は OS 内部用の書体
	const visible = names.filter((n) => !n.startsWith('.'));
	const found = visible.length > 0 ? visible : names;
	if (found.length === 0) found.push(fallbackFileName.replace(FONT_FILE_RE, ''));
	return [...new Set(found.map(normalizeTypstFamily))];
}

export function readFamilyName(bytes: Uint8Array, fallbackFileName: string): string {
	return readFamilyNames(bytes, fallbackFileName)[0];
}

function readFaceFamily(bytes: Uint8Array, view: DataView, faceOffset: number): string | null {
	if (faceOffset + 12 > bytes.byteLength) return null;
	const numTables = view.getUint16(faceOffset + 4, false);
	if (faceOffset + 12 + numTables * 16 > bytes.byteLength) return null;

	let nameOffset = 0;
	let nameLength = 0;
	for (let i = 0; i < numTables; i++) {
		const rec = faceOffset + 12 + i * 16;
		const tag = String.fromCharCode(
			view.getUint8(rec),
			view.getUint8(rec + 1),
			view.getUint8(rec + 2),
			view.getUint8(rec + 3)
		);
		if (tag === 'name') {
			nameOffset = view.getUint32(rec + 8, false);
			nameLength = view.getUint32(rec + 12, false);
			break;
		}
	}

	if (!nameOffset || nameOffset + 6 > bytes.byteLength) return null;

	const count = view.getUint16(nameOffset + 2, false);
	const stringOffset = view.getUint16(nameOffset + 4, false);
	const storageStart = nameOffset + stringOffset;

	type Candidate = { score: number; text: string };
	const byId = new Map<number, Candidate>();

	for (let i = 0; i < count; i++) {
		const rec = nameOffset + 6 + i * 12;
		if (rec + 12 > nameOffset + nameLength || rec + 12 > bytes.byteLength) break;

		const platformID = view.getUint16(rec, false);
		const encodingID = view.getUint16(rec + 2, false);
		const languageID = view.getUint16(rec + 4, false);
		const nameID = view.getUint16(rec + 6, false);
		const length = view.getUint16(rec + 8, false);
		const offset = view.getUint16(rec + 10, false);

		if (nameID !== 1 && nameID !== 16) continue;
		if (storageStart + offset + length > bytes.byteLength) continue;

		const text = decodeNameString(view, storageStart + offset, length, platformID, encodingID);
		if (!text) continue;

		let score = 1;
		if (platformID === 3 && languageID === 0x0409) score = 4;
		else if (platformID === 0) score = 3;
		else if (platformID === 3) score = 2;

		const prev = byId.get(nameID);
		if (!prev || score > prev.score) {
			byId.set(nameID, { score, text });
		}
	}

	return byId.get(16)?.text || byId.get(1)?.text || null;
}