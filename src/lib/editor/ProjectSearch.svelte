<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { CaseSensitive, ChevronRight, FileText, Regex, Replace, ReplaceAll, WholeWord } from '@lucide/svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { replaceAllInText, searchProject, validateQuery, type SearchOptions } from './projectSearch.ts';
	import type { FileScope, ProjectSession } from './projectSession.svelte';

	let {
		session,
		onOpen
	}: {
		session: ProjectSession;
		/** 検索結果を開く（1 始まりの行・列、選択する長さ） */
		onOpen: (scope: FileScope, path: string, line: number, col: number, length: number) => void;
	} = $props();

	let query = $state('');
	let replacement = $state('');
	let showReplace = $state(false);
	let opts = $state<SearchOptions>({ caseSensitive: false, wholeWord: false, regex: false });
	let collapsed = $state<Record<string, boolean>>({});
	let replacing = $state(false);
	let input = $state<HTMLInputElement>();

	export function focus() {
		input?.focus();
		input?.select();
	}

	const queryError = $derived(validateQuery(query, opts));
	const result = $derived.by(() => {
		if (!query || queryError) return null;
		return searchProject(session.textFiles(), query, opts);
	});

	const keyOf = (scope: FileScope, path: string) => `${scope}:${path}`;

	function toggle(key: keyof SearchOptions) {
		opts = { ...opts, [key]: !opts[key] };
	}

	async function replaceIn(targets: { scope: FileScope; path: string }[]) {
		if (!query || queryError || replacing) return;
		const files = session.textFiles().filter((f) => targets.some((t) => t.scope === f.scope && t.path === f.path));
		const edits: { scope: FileScope; path: string; content: string }[] = [];
		let count = 0;
		for (const f of files) {
			const r = replaceAllInText(f.content, query, opts, replacement);
			if (r.count > 0) {
				edits.push({ scope: f.scope, path: f.path, content: r.content });
				count += r.count;
			}
		}
		if (count === 0) return;
		const ok = await dialogs.confirm({
			title: t`${count} 件を置換しますか？`,
			message: t`${edits.length} 個のファイルで「${query}」を「${replacement}」に置き換えます。`,
			confirmLabel: t('置換')
		});
		if (!ok) return;
		replacing = true;
		try {
			await session.replaceInFiles(edits);
			toast.success(t`${count} 件を置換しました。`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('置換に失敗しました。'));
		} finally {
			replacing = false;
		}
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && result?.files[0]) {
			e.preventDefault();
			const f = result.files[0];
			const m = f.matches[0];
			onOpen(f.scope, f.path, m.line, m.col, m.length);
		}
	}
</script>

<div class="search">
	<div class="fields">
		<div class="row">
			<IconButton
				icon={ChevronRight}
				label={showReplace ? t('置換を閉じる') : t('置換を開く')}
				size="sm"
				class="expand {showReplace ? 'open' : ''}"
				onclick={() => (showReplace = !showReplace)}
			/>
			<div class="box" class:invalid={queryError}>
				<input
					bind:this={input}
					bind:value={query}
					class="field-input"
					placeholder={t('検索')}
					aria-label={t('プロジェクト内を検索')}
					spellcheck="false"
					onkeydown={onKeydown}
				/>
				<div class="toggles">
					<button type="button" class="opt" class:on={opts.caseSensitive} aria-pressed={opts.caseSensitive} title={t('大文字と小文字を区別')} onclick={() => toggle('caseSensitive')}>
						<CaseSensitive size={14} aria-hidden={true} />
					</button>
					<button type="button" class="opt" class:on={opts.wholeWord} aria-pressed={opts.wholeWord} title={t('単語単位で検索')} onclick={() => toggle('wholeWord')}>
						<WholeWord size={14} aria-hidden={true} />
					</button>
					<button type="button" class="opt" class:on={opts.regex} aria-pressed={opts.regex} title={t('正規表現を使う')} onclick={() => toggle('regex')}>
						<Regex size={14} aria-hidden={true} />
					</button>
				</div>
			</div>
		</div>
		{#if showReplace}
			<div class="row">
				<span class="spacer"></span>
				<div class="box">
					<input bind:value={replacement} class="field-input" placeholder={t('置換後')} aria-label={t('置換後の文字列')} spellcheck="false" />
				</div>
				<IconButton
					icon={ReplaceAll}
					label={t('すべて置換')}
					size="sm"
					disabled={!result || result.total === 0 || replacing}
					onclick={() => replaceIn(result?.files ?? [])}
				/>
			</div>
		{/if}
		{#if queryError}
			<p class="note error">{queryError}</p>
		{:else if result}
			<p class="note">
				{#if result.total === 0}
					{t('見つかりませんでした')}
				{:else}
					{t`${result.files.length} ファイルで ${result.total}${result.truncated ? '+' : ''} 件`}
				{/if}
			</p>
		{/if}
	</div>

	{#if result && result.total > 0}
		<ul class="results">
			{#each result.files as f (keyOf(f.scope, f.path))}
				{@const key = keyOf(f.scope, f.path)}
				<li>
					<div class="file">
						<button type="button" class="file-toggle" aria-expanded={!collapsed[key]} onclick={() => (collapsed = { ...collapsed, [key]: !collapsed[key] })}>
							<span class="chev" class:open={!collapsed[key]}><ChevronRight size={12} aria-hidden={true} /></span>
							<FileText size={13} aria-hidden={true} />
							<span class="path" title={f.path}>{f.path}</span>
							{#if f.scope === 'preload'}<span class="scope">{t('プリロード')}</span>{/if}
							<span class="count">{f.matches.length}</span>
						</button>
						{#if showReplace}
							<IconButton icon={Replace} label={t('このファイルで置換')} size="sm" class="file-replace" disabled={replacing} onclick={() => replaceIn([f])} />
						{/if}
					</div>
					{#if !collapsed[key]}
						<ul class="matches">
							{#each f.matches as m, i (i)}
								<li>
									<button type="button" class="match" onclick={() => onOpen(f.scope, f.path, m.line, m.col, m.length)} title="{f.path}:{m.line}:{m.col}">
										<span class="text"
											>{m.preview.slice(0, m.previewStart)}<mark
												class:strike={showReplace && replacement !== ''}>{m.preview.slice(m.previewStart, m.previewStart + m.previewLength)}</mark
											>{#if showReplace && replacement !== '' && !opts.regex}<ins>{replacement}</ins>{/if}{m.preview.slice(m.previewStart + m.previewLength)}</span
										>
										<span class="line">{m.line}</span>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.search {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}

	.fields {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 8px 8px 4px;
		flex: none;
		border-bottom: 1px solid var(--border);
	}

	.row {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	.spacer {
		width: var(--control-h-sm);
		flex: none;
	}

	.row :global(.expand svg) {
		transition: transform 0.12s;
	}

	.row :global(.expand.open svg) {
		transform: rotate(90deg);
	}

	.box {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--surface);
	}

	.box:focus-within {
		border-color: var(--accent);
		box-shadow: var(--focus-ring);
	}

	.box.invalid {
		border-color: var(--danger);
	}

	.field-input {
		flex: 1;
		min-width: 0;
		height: 26px;
		padding: 0 6px;
		border: none;
		background: none;
		color: var(--text);
		font-size: var(--fs-sm);
		outline: none;
	}

	.toggles {
		display: flex;
		gap: 1px;
		padding-right: 2px;
	}

	.opt {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 22px;
		border: 1px solid transparent;
		border-radius: 4px;
		background: none;
		color: var(--text-subtle);
	}

	.opt:hover {
		color: var(--text);
		background: var(--surface-2);
	}

	.opt.on {
		color: var(--accent-soft-text);
		background: var(--accent-soft);
		border-color: var(--accent);
	}

	.note {
		margin: 2px 0 0 calc(var(--control-h-sm) + 2px);
		font-size: var(--fs-xs);
		color: var(--text-muted);
	}

	.note.error {
		color: var(--danger);
	}

	.results,
	.matches {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.results {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 4px 0;
	}

	.file {
		display: flex;
		align-items: center;
		padding-right: 4px;
	}

	.file :global(.file-replace) {
		opacity: 0;
	}

	.file:hover :global(.file-replace),
	.file :global(.file-replace:focus-visible) {
		opacity: 1;
	}

	.file-toggle {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 6px;
		border: none;
		background: none;
		color: var(--text);
		font-size: var(--fs-sm);
		text-align: left;
	}

	.file-toggle:hover {
		background: var(--surface-2);
	}

	.chev {
		display: inline-flex;
		color: var(--text-subtle);
		transition: transform 0.12s;
	}

	.chev.open {
		transform: rotate(90deg);
	}

	.path {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.scope {
		font-size: 10px;
		color: var(--text-subtle);
	}

	.count {
		min-width: 18px;
		padding: 0 5px;
		border-radius: 9px;
		background: var(--surface-3);
		color: var(--text-muted);
		font-size: 10px;
		text-align: center;
	}

	.match {
		display: flex;
		align-items: baseline;
		gap: 6px;
		width: 100%;
		padding: 3px 8px 3px 30px;
		border: none;
		background: none;
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		text-align: left;
	}

	.match:hover {
		background: var(--surface-2);
		color: var(--text);
	}

	.text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: pre;
	}

	mark {
		border-radius: 2px;
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}

	mark.strike {
		text-decoration: line-through;
		background: color-mix(in srgb, var(--danger) 18%, transparent);
		color: inherit;
	}

	ins {
		text-decoration: none;
		border-radius: 2px;
		background: color-mix(in srgb, var(--success, #2f9e64) 22%, transparent);
		color: var(--text);
	}

	.line {
		flex: none;
		color: var(--text-subtle);
		font-size: 10px;
	}
</style>
