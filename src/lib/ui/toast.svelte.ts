export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
	id: number;
	tone: ToastTone;
	message: string;
	action?: { label: string; href?: string; onClick?: () => void };
}

let nextId = 1;

class ToastStore {
	items = $state<ToastItem[]>([]);

	show(message: string, tone: ToastTone = 'info', options?: { action?: ToastItem['action']; duration?: number }) {
		const id = nextId++;
		this.items.push({ id, tone, message, action: options?.action });
		const duration = options?.duration ?? (tone === 'error' ? 7000 : 3500);
		if (duration > 0) setTimeout(() => this.dismiss(id), duration);
		return id;
	}

	success(message: string, options?: { action?: ToastItem['action']; duration?: number }) {
		return this.show(message, 'success', options);
	}

	error(message: string, options?: { action?: ToastItem['action']; duration?: number }) {
		return this.show(message, 'error', options);
	}

	info(message: string, options?: { action?: ToastItem['action']; duration?: number }) {
		return this.show(message, 'info', options);
	}

	dismiss(id: number) {
		this.items = this.items.filter((t) => t.id !== id);
	}
}

export const toast = new ToastStore();
