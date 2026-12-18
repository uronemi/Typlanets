/**
 * Rust 側の typst-ide（補完・ホバー・定義へ移動）への問い合わせ。
 * 位置はすべて UTF-16 オフセット（CodeMirror の位置と同じ）。
 */
import { invoke } from '@tauri-apps/api/core';
import { buildIdeRequest, type CompileInput } from '#lib/compiler.ts';

export interface IdeCompletion {
	label: string;
	apply: string | null;
	detail: string | null;
	kind: string;
}

export interface IdeCompleteResult {
	from: number;
	items: IdeCompletion[];
}

export interface IdeHover {
	kind: 'text' | 'code';
	value: string;
}

export interface IdeDefinition {
	path: string;
	/** ファイル全体が対象（#import など）の場合は null */
	offset: number | null;
}

export interface SourceJump {
	path: string;
	offset: number;
}

export interface PreviewJump {
	page: number;
	x: number;
	y: number;
}

export interface IdeClient {
	/** プレビュー上の位置（ページ 1 始まり・pt）に対応するソース位置 */
	jumpFromClick(page: number, x: number, y: number): Promise<SourceJump | null>;
	/** ソースのカーソル位置に対応するプレビュー上の位置 */
	jumpFromCursor(offset: number): Promise<PreviewJump | null>;
	complete(offset: number, explicit: boolean): Promise<IdeCompleteResult | null>;
	hover(offset: number): Promise<IdeHover | null>;
	definition(offset: number): Promise<IdeDefinition | null>;
}

/** 現在のプロジェクト状態とアクティブなファイルを都度読み出す IDE クライアントを作る */
export function createIdeClient(getInput: () => CompileInput, getPath: () => string): IdeClient {
	const request = (offset: number, explicit = false) => ({
		req: { ...buildIdeRequest(getInput()), path: getPath(), offset, explicit }
	});
	// 入力途中の失敗（存在しないファイルなど）は補完を出さないだけで済ませる
	const safe = async <T>(run: () => Promise<T>): Promise<T | null> => {
		try {
			return await run();
		} catch {
			return null;
		}
	};
	return {
		complete: (offset, explicit) => safe(() => invoke<IdeCompleteResult>('ide_complete', request(offset, explicit))),
		hover: (offset) => safe(() => invoke<IdeHover | null>('ide_hover', request(offset))),
		jumpFromClick: (page, x, y) =>
			safe(() => invoke<SourceJump | null>('ide_jump_from_click', { req: { ...buildIdeRequest(getInput()), page, x, y } })),
		jumpFromCursor: (offset) => safe(() => invoke<PreviewJump | null>('ide_jump_from_cursor', request(offset))),
		definition: (offset) => safe(() => invoke<IdeDefinition | null>('ide_definition', request(offset)))
	};
}
