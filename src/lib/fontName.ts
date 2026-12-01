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

export function readFamilyName(bytes: Uint8Array, fallbackFileName: string): string {
	const fallback = fallbackFileName.replace(/\.(ttf|otf)$/i, '');
	if (bytes.byteLength < 12) return normalizeTypstFamily(fallback);

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const numTables = view.getUint16(4, false);
	if (12 + numTables * 16 > bytes.byteLength) return normalizeTypstFamily(fallback);

	let nameOffset = 0;
	let nameLength = 0;
	for (let i = 0; i < numTables; i++) {
		const rec = 12 + i * 16;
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

	if (!nameOffset || nameOffset + 6 > bytes.byteLength) return normalizeTypstFamily(fallback);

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

	const raw = byId.get(16)?.text || byId.get(1)?.text || fallback;
	return normalizeTypstFamily(raw);
}