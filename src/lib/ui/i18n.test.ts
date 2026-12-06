import { afterEach, describe, expect, it } from 'vitest';
import { i18n, t } from './i18n.svelte';
import { en } from './i18n.en';

afterEach(() => i18n.set('ja'));

describe('t', () => {
	it('日本語では原文をそのまま返し、パラメータを埋め込む', () => {
		expect(t('保存済み')).toBe('保存済み');
		expect(t('{n} ページ', { n: 3 })).toBe('3 ページ');
		expect(t`最終 Push: ${'今'}`).toBe('最終 Push: 今');
	});

	it('英語では辞書を引き、名前付き・位置指定の埋め込みに対応する', () => {
		i18n.locale = 'en';
		expect(t('保存済み')).toBe('Saved');
		expect(t('{n} ページ', { n: 3 })).toBe('3 pages');
		expect(t`${4} 件のプロジェクト`).toBe('4 projects');
		expect(t`${1}/${2} に紐づけました。`).toBe('Linked to 1/2.');
	});

	it('辞書にない文字列は原文のまま返す', () => {
		i18n.locale = 'en';
		expect(t('未登録の文')).toBe('未登録の文');
	});

	it('辞書の値は原文と同じプレースホルダを持つ', () => {
		for (const [ja, text] of Object.entries(en)) {
			const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
			expect(ph(text), ja).toBe(ph(ja));
		}
	});
});
