<script lang="ts">
  import { EditorView, basicSetup } from 'codemirror';
  import { EditorState } from '@codemirror/state';
  import { keymap } from '@codemirror/view';
  import { indentWithTab } from '@codemirror/commands';
  import { indentUnit, syntaxHighlighting } from '@codemirror/language';
  import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
  import {
    typst_lezer,
    typstLezerLinter,
    TypstHighlightSytle
  } from 'codemirror-lang-typst/lezer';
  import { onMount } from 'svelte';
  import type { Diagnostic } from './compiler';

  let {
    value = $bindable(''),
    diagnostics = []
  }: {
    value?: string;
    diagnostics?: Diagnostic[];
  } = $props();

  let host: HTMLDivElement;
  let view = $state.raw<EditorView | undefined>(undefined);

  // typst.ts の診断を波線で出すため、Lezer 側の簡易 linter だけ外して競合を防ぐ
  function createTypstSupport() {
    const lang = typst_lezer();
    const support = Array.isArray(lang.support)
      ? lang.support.filter((ext) => ext !== typstLezerLinter)
      : lang.support;
    return [lang.language, support, syntaxHighlighting(TypstHighlightSytle)];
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
      return {
        from,
        to,
        severity: d.severity,
        message: d.message
      };
    });
  }

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          ...createTypstSupport(),
          lintGutter(),
          indentUnit.of('  '), // インデント 1 段 = スペース 2 個
          EditorState.tabSize.of(2), // 表示上の Tab 幅も 2
          keymap.of([indentWithTab]), // Tab で字下げ、Shift + Tab で字上げ
          EditorView.updateListener.of((u) => {
            if (u.docChanged) value = u.state.doc.toString();
          })
        ]
      })
    });
    return () => {
      view?.destroy();
      view = undefined;
    };
  });

  // 外部から value が更新されたとき（復元・ファイル読み込み）にエディタへ反映する
  $effect(() => {
    const next = value;
    if (!view) return;
    const current = view.state.doc.toString();
    if (next !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: next }
      });
    }
  });

  // 診断パネルのクリックから該当行へジャンプする
  export function jumpToLine(lineNumber: number) {
    if (!view) return;
    const clamped = Math.min(Math.max(1, lineNumber), view.state.doc.lines);
    const line = view.state.doc.line(clamped);
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' })
    });
    view.focus();
  }
</script>

<div bind:this={host} style="height:100%; overflow:auto;"></div>