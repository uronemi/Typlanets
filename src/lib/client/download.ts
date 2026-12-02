/** Blob をファイルとしてダウンロードさせる */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** バイト列をファイルとしてダウンロードさせる */
export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/octet-stream'): void {
	downloadBlob(new Blob([new Uint8Array(bytes)], { type }), filename);
}
