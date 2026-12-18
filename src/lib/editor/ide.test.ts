import { beforeEach, describe, expect, it, vi } from 'vitest';

// vi.fn は拒否された Promise を未処理の拒否として記録してしまうため、普通の関数で差し替える
let impl: (cmd: string, args: unknown) => Promise<unknown> = async () => null;
const calls: [string, unknown][] = [];
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (cmd: string, args: unknown) => {
		calls.push([cmd, args]);
		return impl(cmd, args);
	}
}));

import { createIdeClient } from '#lib/editor/ide.ts';
import type { CompileInput } from '#lib/compiler.ts';

const input: CompileInput = {
	root: '/ws',
	entryFile: 'main.typ',
	files: [
		{ kind: 'text', path: 'main.typ', content: '#ima', updatedAt: 0 },
		{ kind: 'binary', path: 'a.png', size: 3, mimeType: 'image/png', updatedAt: 0 }
	]
};

describe('createIdeClient', () => {
	beforeEach(() => {
		calls.length = 0;
	});

	it('テキストだけを overlay にして、現在のファイルと位置を送る', async () => {
		impl = async () => ({ from: 1, items: [] });
		const ide = createIdeClient(() => input, () => 'main.typ');
		await ide.complete(4, true);
		expect(calls).toEqual([
			['ide_complete', { req: { root: '/ws', main: 'main.typ', overlay: { 'main.typ': '#ima' }, inputs: {}, path: 'main.typ', offset: 4, explicit: true } }]
		]);
	});

	it('Rust 側のエラーは null にして握りつぶす（入力途中は失敗しうる）', async () => {
		impl = async () => {
			throw new Error('x');
		};
		const ide = createIdeClient(() => input, () => 'main.typ');
		expect(await ide.complete(1, false)).toBeNull();
		expect(await ide.hover(1)).toBeNull();
		expect(await ide.definition(1)).toBeNull();
	});
});
