import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * プロジェクトの内容を使った補完（codemirror-lang-typst の組み込み補完に追加する）。
 * - #import / #include / #image(...) などの文字列の中: プロジェクト内のファイルパス
 * - @ の後: 他のファイルで定義されたラベル（同じファイルのラベルは組み込みの補完が出す）
 */
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete';

export interface CompletionData {
	/** 補完しているファイルのパス（相対パスの基準） */
	currentPath: string;
	/** プロジェクト・プリロード・共通テンプレートのファイルパス */
	paths: string[];
	/** 全ファイルのラベル（ラベル名と定義しているファイル） */
	labels: { name: string; path: string }[];
}

type PathKind = 'typ' | 'image' | 'bib' | 'csv' | 'json' | 'yaml' | 'toml' | 'xml' | 'any';

const EXTENSIONS: Record<Exclude<PathKind, 'any'>, RegExp> = {
	typ: /\.typ$/i,
	image: /\.(png|jpe?g|gif|svg|webp|pdf)$/i,
	bib: /\.(bib|ya?ml)$/i,
	csv: /\.csv$/i,
	json: /\.json$/i,
	yaml: /\.ya?ml$/i,
	toml: /\.toml$/i,
	xml: /\.xml$/i
};

const FUNC_KIND: Record<string, PathKind> = {
	image: 'image',
	bibliography: 'bib',
	csv: 'csv',
	json: 'json',
	yaml: 'yaml',
	toml: 'toml',
	xml: 'xml',
	read: 'any',
	cbor: 'any',
	plugin: 'any'
};

/** カーソル直前の行テキストから、ファイルパスを補完すべき文字列の中かを判定する */
export function pathContext(lineBefore: string): { kind: PathKind; partial: string } | null {
	const imp = lineBefore.match(/#?(?:import|include)\s+"([^"\n]*)$/);
	if (imp) return { kind: 'typ', partial: imp[1] };
	const call = lineBefore.match(/(?:^|[^\w-])(image|bibliography|csv|json|yaml|toml|xml|read|cbor|plugin)\(\s*"([^"\n]*)$/);
	if (call) return { kind: FUNC_KIND[call[1]], partial: call[2] };
	return null;
}

/** from のディレクトリから見た target の相対パス */
export function relativePath(fromFile: string, target: string): string {
	const fromDir = fromFile.split('/').slice(0, -1);
	const to = target.split('/');
	let i = 0;
	while (i < fromDir.length && i < to.length - 1 && fromDir[i] === to[i]) i += 1;
	return [...Array(fromDir.length - i).fill('..'), ...to.slice(i)].join('/');
}

const LABEL_RE = /<([\p{L}_][\p{L}\p{N}_:.-]*)>/gu;

/** テキストから定義されているラベル名を集める */
export function collectLabels(text: string): string[] {
	return [...text.matchAll(LABEL_RE)].map((m) => m[1]);
}

export function projectCompletionSource(getData: () => CompletionData | null): CompletionSource {
	return (context: CompletionContext): CompletionResult | null => {
		const data = getData();
		if (!data) return null;
		const line = context.state.doc.lineAt(context.pos);
		const before = line.text.slice(0, context.pos - line.from);

		const pathCtx = pathContext(before);
		if (pathCtx) {
			const pattern = pathCtx.kind === 'any' ? null : EXTENSIONS[pathCtx.kind];
			const options: Completion[] = [...new Set(data.paths)]
				.filter((p) => p !== data.currentPath && (!pattern || pattern.test(p)))
				.map((p) => ({ label: relativePath(data.currentPath, p), type: 'text', detail: t('ファイル'), boost: 10 }));
			if (options.length === 0) return null;
			return { from: context.pos - pathCtx.partial.length, options, validFor: /^[^"\n]*$/ };
		}

		const ref = before.match(/(?:^|[^\w@])@([\p{L}\p{N}_:.-]*)$/u);
		if (ref) {
			const local = new Set(collectLabels(context.state.doc.toString()));
			const seen = new Set<string>();
			const options: Completion[] = [];
			for (const l of data.labels) {
				if (local.has(l.name) || seen.has(l.name)) continue;
				seen.add(l.name);
				options.push({ label: l.name, type: 'constant', detail: l.path });
			}
			if (options.length === 0) return null;
			return { from: context.pos - ref[1].length, options, validFor: /^[\p{L}\p{N}_:.-]*$/u };
		}
		return null;
	};
}
