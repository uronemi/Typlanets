declare module 'codemirror-lang-typst/lezer' {
	export const typst_lezer: () => {
		language: import('@codemirror/state').Extension;
		support: import('@codemirror/state').Extension | import('@codemirror/state').Extension[];
	};
	export const typstLezerLinter: import('@codemirror/state').Extension;
	export const TypstHighlightSytle: import('@codemirror/language').HighlightStyle;
}
/** vite.config.ts の define で埋め込む typst.ts の版 */
declare const __TYPST_VERSION__: string;
