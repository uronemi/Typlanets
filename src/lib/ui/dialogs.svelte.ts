/**
 * window.alert / confirm / prompt の置き換え。
 * Promise を返すので `if (!(await dialogs.confirm({...}))) return;` のように使える。
 * 表示は +layout.svelte に置いた <DialogHost /> が担当する。
 */

export interface ConfirmOptions {
	title: string;
	message?: string;
	confirmLabel?: string;
	cancelLabel?: string;
	danger?: boolean;
}

export interface PromptOptions {
	title: string;
	message?: string;
	label?: string;
	defaultValue?: string;
	placeholder?: string;
	confirmLabel?: string;
	/** エラーメッセージを返すと確定できない。null / undefined なら OK */
	validate?: (value: string) => string | null | undefined;
	/** 入力欄の初期選択範囲（拡張子を除いて選択したい場合など） */
	selectRange?: [number, number];
}

export interface AlertOptions {
	title: string;
	message?: string;
	okLabel?: string;
}

type Request =
	| { kind: 'confirm'; options: ConfirmOptions; resolve: (v: boolean) => void }
	| { kind: 'prompt'; options: PromptOptions; resolve: (v: string | null) => void }
	| { kind: 'alert'; options: AlertOptions; resolve: () => void };

class DialogService {
	queue = $state<Request[]>([]);

	get current(): Request | undefined {
		return this.queue[0];
	}

	confirm(options: ConfirmOptions): Promise<boolean> {
		return new Promise((resolve) => this.queue.push({ kind: 'confirm', options, resolve }));
	}

	prompt(options: PromptOptions): Promise<string | null> {
		return new Promise((resolve) => this.queue.push({ kind: 'prompt', options, resolve }));
	}

	alert(options: AlertOptions): Promise<void> {
		return new Promise((resolve) => this.queue.push({ kind: 'alert', options, resolve }));
	}

	/** DialogHost から呼ぶ */
	settle(value: boolean | string | null | undefined): void {
		const req = this.queue.shift();
		if (!req) return;
		if (req.kind === 'confirm') req.resolve(Boolean(value));
		else if (req.kind === 'prompt') req.resolve(typeof value === 'string' ? value : null);
		else req.resolve();
	}
}

export const dialogs = new DialogService();
