<script lang="ts">
  import { t as trans } from '#lib/ui/i18n.svelte.ts';
  import { EditorView, basicSetup } from 'codemirror';
  import { EditorState, type Extension } from '@codemirror/state';
  import { hoverTooltip, keymap } from '@codemirror/view';
  import { autocompletion, snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
  import { indentWithTab } from '@codemirror/commands';
  import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
  import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
  import { tags as t } from '@lezer/highlight';
  import { typst_lezer, typstLezerLinter } from 'codemirror-lang-typst/lezer';
  import { onMount } from 'svelte';
  import type { Diagnostic } from '#lib/compiler.ts';
  import type { IdeClient, IdeDefinition } from '#lib/editor/ide.ts';
  import { projectCompletionSource, type CompletionData } from '#lib/editor/completion.ts';

  let {
    value = $bindable(''),
    diagnostics = [],
    compact = false,
    label = trans('Typst ソースコード'),
    completion,
    ide,
    onjump,
    onpasteimage,
    onchange
  }: {
    value?: string;
    diagnostics?: Diagnostic[];
    /** スライドカード内などの小さな埋め込み用（行番号や折りたたみを省く） */
    compact?: boolean;
    label?: string;
    /** プロジェクトのファイルパス・ラベルの補完に使うデータ（省略時は組み込みの補完のみ） */
    completion?: () => CompletionData | null;
    /** typst-ide（Rust）による補完・ホバー・定義へ移動。省略時は組み込みの補完のみ */
    ide?: IdeClient;
    /** 定義へ移動した結果（別ファイルを開く処理は呼び出し側が行う） */
    onjump?: (target: IdeDefinition) => void;
    /** 画像が貼り付けられたとき。保存して挿入するテキストを返す（null なら何もしない） */
    onpasteimage?: (file: File) => Promise<string | null>;
    onchange?: (value: string) => void;
  } = $props();

  // 組み込みの補完と並べて使う（autocompletion の override は使わない）
  // 補完ソースは同じ関数を使い続ける（呼ぶたびに作り直すと、別のソースとみなされて結果が捨てられる）
  const projectSource = projectCompletionSource(() => completion?.() ?? null);
  const projectCompletion = EditorState.languageData.of(() => [{ autocomplete: projectSource }]);

  const COMPLETION_TYPES: Record<string, string> = {
    func: 'function',
    type: 'class',
    param: 'property',
    constant: 'constant',
    path: 'text',
    package: 'namespace',
    label: 'variable',
    font: 'text',
    symbol: 'constant',
    syntax: 'keyword'
  };

  async function ideSource(ctx: CompletionContext): Promise<CompletionResult | null> {
    if (!ide) return null;
    const res = await ide.complete(ctx.pos, ctx.explicit);
    if (ctx.aborted || !res || res.items.length === 0) return null;
    const options: Completion[] = res.items.map((c) => {
      const base = { label: c.label, detail: c.detail ?? undefined, type: COMPLETION_TYPES[c.kind] ?? 'text' };
      // Typst のスニペット記法（${name}）は CodeMirror のスニペットとして展開する
      return c.apply && c.apply.includes('${') ? snippetCompletion(c.apply, base) : c.apply ? { ...base, apply: c.apply } : base;
    });
    // 入力ごとに Rust へ問い合わせ直す（絞り込みは CodeMirror 側に任せない）
    return { from: res.from, options, filter: true };
  }

  const ideHover = hoverTooltip(async (_view, pos) => {
    const info = ide ? await ide.hover(pos) : null;
    if (!info) return null;
    return {
      pos,
      above: true,
      create() {
        // 文字列は textContent で入れる（HTML として解釈しない）
        const dom = document.createElement(info.kind === 'code' ? 'pre' : 'div');
        dom.className = 'cm-ide-hover';
        dom.textContent = info.value;
        return { dom };
      }
    };
  });

  async function gotoDefinition(v: EditorView, pos: number): Promise<boolean> {
    const target = ide ? await ide.definition(pos) : null;
    if (!target) return false;
    if (onjump) onjump(target);
    v.focus();
    return true;
  }

  const ideKeymap = keymap.of([
    {
      key: 'F12',
      run: (v) => {
        void gotoDefinition(v, v.state.selection.main.head);
        return true;
      }
    }
  ]);

  // Cmd（Windows / Linux は Ctrl）+ クリックで定義へ移動
  const ideClick = EditorView.domEventHandlers({
    mousedown(e, v) {
      if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
      const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos === null) return false;
      e.preventDefault();
      void gotoDefinition(v, pos);
      return true;
    }
  });

  // クリップボードの画像を貼り付けたら、呼び出し側で保存してコードを挿入する
  const pasteImage = EditorView.domEventHandlers({
    paste(e, v) {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file || !onpasteimage) return false;
      e.preventDefault();
      void onpasteimage(file).then((text) => {
        if (!text) return;
        const sel = v.state.selection.main;
        v.dispatch({ changes: { from: sel.from, to: sel.to, insert: text }, selection: { anchor: sel.from + text.length } });
      });
      return true;
    }
  });

  let host: HTMLDivElement;
  let view = $state.raw<EditorView | undefined>(undefined);

  // 色はすべて CSS 変数で指定し、ライト / ダークの切り替えに追従させる
  const highlight = HighlightStyle.define([
    { tag: t.heading, color: 'var(--syn-heading)', fontWeight: '600' },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.link, color: 'var(--syn-link)', textDecoration: 'underline' },
    { tag: t.monospace, color: 'var(--syn-raw)' },
    { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
    { tag: t.keyword, color: 'var(--syn-keyword)' },
    { tag: t.string, color: 'var(--syn-string)' },
    { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
    { tag: t.function(t.variableName), color: 'var(--syn-function)' },
    { tag: t.propertyName, color: 'var(--syn-property)' },
    { tag: t.labelName, color: 'var(--syn-label)' },
    { tag: t.escape, color: 'var(--syn-escape)' },
    { tag: [t.operator, t.punctuation, t.paren], color: 'var(--syn-punct)' },
    { tag: t.invalid, color: 'var(--danger)' }
  ]);

  const theme = EditorView.theme({
    '&': {
      height: '100%',
      fontSize: '13.5px',
      backgroundColor: 'var(--surface)',
      color: 'var(--text)'
    },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65' },
    '.cm-content': { caretColor: 'var(--accent)', padding: '10px 0' },
    '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '.cm-gutters': {
      backgroundColor: 'var(--surface)',
      color: 'var(--text-subtle)',
      border: 'none'
    },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-muted)' },
    '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--accent) 5%, transparent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent) !important'
    },
    '.cm-matchingBracket': {
      backgroundColor: 'color-mix(in srgb, var(--accent) 18%, transparent)',
      outline: 'none'
    },
    '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warning) 30%, transparent)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: '6px',
      boxShadow: 'var(--shadow-pop)',
      color: 'var(--text)'
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: 'var(--accent-soft)',
      color: 'var(--accent-soft-text)'
    },
    '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text)' },
    '.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
    '.cm-textfield': {
      backgroundColor: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: '4px'
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: '4px'
    },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--surface-3)',
      border: 'none',
      color: 'var(--text-muted)'
    },
    '.cm-ide-hover': {
      margin: '0',
      padding: '6px 10px',
      maxWidth: '520px',
      whiteSpace: 'pre-wrap',
      fontFamily: 'var(--font-mono)',
      fontSize: '12px'
    },
    '.cm-diagnostic': { padding: '4px 8px' },
    '.cm-lintRange-error': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--danger)',
      textUnderlineOffset: '3px'
    },
    '.cm-lintRange-warning': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--warning)',
      textUnderlineOffset: '3px'
    }
  });

  // typst.ts の診断を波線で出すため、Lezer 側の簡易 linter だけ外して競合を防ぐ
  function createTypstSupport(): Extension[] {
    const lang = typst_lezer();
    const support = Array.isArray(lang.support)
      ? lang.support.filter((ext) => ext !== typstLezerLinter)
      : lang.support;
    return [lang.language, support, syntaxHighlighting(highlight)];
  }

  // 1 始まりの行・列を CodeMirror の文字位置へ変換する
  function toCmDiagnostics(state: EditorState, list: Diagnostic[]): CmDiagnostic[] {
    const doc = state.doc;
    return list.map((d) => {
      const startLine = doc.line(Math.min(Math.max(1, d.startLine), doc.lines));
      const endLine = doc.line(Math.min(Math.max(1, d.endLine), doc.lines));
      let from = Math.min(startLine.from + Math.max(0, d.startCol - 1), startLine.to);
      let to = Math.min(endLine.from + Math.max(0, d.endCol - 1), endLine.to);
      if (to <= from) {
        to = Math.min(from + 1, startLine.to);
        if (to <= from) from = startLine.from;
      }
      return { from, to, severity: d.severity, message: d.message };
    });
  }

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          theme,
          ...createTypstSupport(),
          // IDE があれば typst-ide の補完で組み込みの補完を置き換える（重複を避ける）
          ide ? [autocompletion({ override: [ideSource] }), ideHover, ideKeymap, ideClick] : projectCompletion,
          compact ? [] : lintGutter(),
          onpasteimage ? pasteImage : [],
          compact ? EditorView.theme({ '.cm-gutters': { display: 'none' } }) : [],
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          indentUnit.of('  '), // インデント 1 段 = スペース 2 個
          EditorState.tabSize.of(2),
          keymap.of([indentWithTab]), // Tab で字下げ、Shift + Tab で字上げ
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            const next = u.state.doc.toString();
            value = next;
            onchange?.(next);
          })
        ]
      })
    });
    return () => {
      view?.destroy();
      view = undefined;
    };
  });

  // 外部から value が更新されたとき（ファイル切替・読み込み）にエディタへ反映する
  $effect(() => {
    const next = value;
    if (!view) return;
    const current = view.state.doc.toString();
    if (next !== current) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: next } });
    }
  });

  // コンパイル診断を波線として表示する
  $effect(() => {
    const list = diagnostics;
    if (!view) return;
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(view.state, list)));
  });

  /** 診断パネルなどから該当位置へ移動する */
  /** 指定位置へ移動する。length を渡すとその範囲を選択する（検索結果など） */
  export function jumpTo(lineNumber: number, column = 1, length = 0) {
    if (!view) return;
    const doc = view.state.doc;
    const line = doc.line(Math.min(Math.max(1, lineNumber), doc.lines));
    const pos = Math.min(line.from + Math.max(0, column - 1), line.to);
    const head = Math.min(pos + Math.max(0, length), doc.length);
    view.dispatch({
      selection: { anchor: pos, head },
      effects: EditorView.scrollIntoView(pos, { y: 'center' })
    });
    view.focus();
  }

  /** カーソル位置（UTF-16 オフセット） */
  export function cursorOffset(): number {
    return view?.state.selection.main.head ?? 0;
  }

  export function focus() {
    view?.focus();
  }
</script>

<div bind:this={host} class="editor-host" class:compact></div>

<style>
  .editor-host {
    height: 100%;
    overflow: hidden;

    /* シンタックスハイライト（ライト） */
    --syn-heading: #1d3fa8;
    --syn-link: #2d5bd0;
    --syn-raw: #8a4b0f;
    --syn-comment: #7e879f;
    --syn-keyword: #8b2fc9;
    --syn-string: #1b7a4a;
    --syn-number: #b3501a;
    --syn-function: #2457c5;
    --syn-property: #0f6d86;
    --syn-label: #a0337a;
    --syn-escape: #b3501a;
    --syn-punct: #5b6580;
  }

  .compact {
    height: auto;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme='light'])) .editor-host {
      --syn-heading: #9fbaff;
      --syn-link: #7ea4ff;
      --syn-raw: #e5b27a;
      --syn-comment: #6d7795;
      --syn-keyword: #d19bff;
      --syn-string: #7fd8a6;
      --syn-number: #f2a77a;
      --syn-function: #8fb3ff;
      --syn-property: #6fd0e6;
      --syn-label: #f09bd0;
      --syn-escape: #f2a77a;
      --syn-punct: #9ba5c1;
    }
  }

  :global(:root[data-theme='dark']) .editor-host {
    --syn-heading: #9fbaff;
    --syn-link: #7ea4ff;
    --syn-raw: #e5b27a;
    --syn-comment: #6d7795;
    --syn-keyword: #d19bff;
    --syn-string: #7fd8a6;
    --syn-number: #f2a77a;
    --syn-function: #8fb3ff;
    --syn-property: #6fd0e6;
    --syn-label: #f09bd0;
    --syn-escape: #f2a77a;
    --syn-punct: #9ba5c1;
  }

  .editor-host :global(.cm-editor) {
    height: 100%;
  }

  .compact :global(.cm-editor) {
    height: auto;
  }

  .editor-host :global(.cm-editor.cm-focused) {
    outline: none;
  }
</style>
