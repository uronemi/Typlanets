function base64ToArrayBuffer(base64: string): ArrayBuffer {
	const bin = atob(base64.trim());
	const buf = new ArrayBuffer(bin.length);
	const view = new Uint8Array(buf);
	for (let i = 0; i < bin.length; i++) {
		view[i] = bin.charCodeAt(i);
	}
	return buf;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let bin = '';
	for (let i = 0; i < bytes.byteLength; i++) {
		bin += String.fromCharCode(bytes[i]);
	}
	return btoa(bin);
}

async function importAesKey(base64Key: string): Promise<CryptoKey> {
	const raw = base64ToArrayBuffer(base64Key);
	if (raw.byteLength !== 32) {
		throw new Error('TOKEN_ENCRYPTION_KEY は 32 バイトの Base64 文字列である必要があります。');
	}
	return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plainText: string, base64Key: string): Promise<string> {
	const key = await importAesKey(base64Key);
	const ivBuf = new ArrayBuffer(12);
	const iv = new Uint8Array(ivBuf);
	crypto.getRandomValues(iv);

	const encoded = new TextEncoder().encode(plainText);
	const plainBuf = new ArrayBuffer(encoded.byteLength);
	new Uint8Array(plainBuf).set(encoded);

	const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBuf);
	return `${arrayBufferToBase64(ivBuf)}.${arrayBufferToBase64(cipherBuf)}`;
}

export async function decryptSecret(cipherText: string, base64Key: string): Promise<string> {
	const [ivB64, dataB64] = cipherText.split('.');
	if (!ivB64 || !dataB64) {
		throw new Error('暗号化データの形式が不正です。');
	}
	const key = await importAesKey(base64Key);
	const iv = new Uint8Array(base64ToArrayBuffer(ivB64));
	const data = base64ToArrayBuffer(dataB64);

	const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
	return new TextDecoder().decode(plainBuf);
}
