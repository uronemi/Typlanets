declare module 'codemirror-lang-typst/lezer' {
	export const typst_lezer: () => {
		language: import('@codemirror/state').Extension;
		support: import('@codemirror/state').Extension | import('@codemirror/state').Extension[];
	};
	export const typstLezerLinter: import('@codemirror/state').Extension;
	export const TypstHighlightSytle: import('@codemirror/language').HighlightStyle;
}