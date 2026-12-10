<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { onMount } from 'svelte';
	import { Copy, Check, Trash2, Upload } from '@lucide/svelte';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import {
		BUILTIN_FONTS,
		DISTRIBUTED_FONTS,
		TYPST_STANDARD_FONTS,
		buildFontPreamble,
		type CatalogFontCategory,
		type DefaultFontKind
	} from '#lib/fontCatalog.ts';
	import {
		addUserFont,
		deleteUserFont,
		familiesOf,
		syncResidentFontsWithCloud,
		type UserFont
	} from '#lib/userFonts.ts';
	import { FONT_FILE_RE } from '#lib/fontName.ts';
	import { preferences } from '#lib/client/preferences.svelte.ts';
	import { session } from '#lib/client/session.svelte.ts';

	let {
		onFontsChanged
	}: {
		/** フォントの追加・削除後に呼ばれる（エディタではコンパイラを作り直す） */
		onFontsChanged?: () => void;
	} = $props();

	const MAX_FILE_BYTES = 15 * 1024 * 1024;

	let userFonts = $state<UserFont[]>([]);
	let loading = $state(true);
	let uploading = $state(false);
	/** 追加するフォントの保存先。保存せず、毎回サーバーに送らない側から始める */
	let target = $state<'local' | 'sync'>('local');
	let dragOver = $state(false);
	/** 追加するフォントの分類（ファイル選択とドロップの両方に使う） */
	let addCategory = $state<CatalogFontCategory>('latin');
	let copied = $state('');
	let savingDefault = $state(false);
	/** 「フォント名を直接入力」を開いている分類と、その入力中の値 */
	let customKind = $state<DefaultFontKind | null>(null);
	let customFamily = $state('');
	let fileInput = $state<HTMLInputElement>();

	const uploadedFonts = $derived(userFonts.filter((f) => f.source !== 'catalog'));

	interface AvailableFont {
		key: string;
		label: string;
		family: string;
		category: CatalogFontCategory;
		kind: 'builtin' | 'synced' | 'local';
		note?: string;
		remove?: () => Promise<void>;
	}

	const available = $derived<AvailableFont[]>([
		...TYPST_STANDARD_FONTS.map((f) => ({
			key: `t:${f.family}`,
			label: f.family,
			family: f.family,
			category: f.category,
			kind: 'builtin' as const,
			note: t(f.description)
		})),
		...BUILTIN_FONTS.map((b) => ({ key: `b:${b.id}`, label: t(b.label), family: b.family, category: b.category, kind: 'builtin' as const })),
		...DISTRIBUTED_FONTS.map((d) => ({
			key: `c:${d.id}`,
			label: t(d.label),
			family: d.family,
			category: d.category,
			kind: 'builtin' as const,
			note: t`使うと自動で読み込み（${d.approxSizeLabel.replace(/^約 /, '').replace(/ \(.*\)$/, '')}）`
		})),
		...uploadedFonts.flatMap((f) =>
			// 1 ファイルに複数の書体が入っている場合はそれぞれ並べ、削除ボタンは先頭にだけ付ける
			familiesOf(f).map((family, i) => ({
				key: `u:${f.id}:${family}`,
				label: f.fileName.replace(FONT_FILE_RE, ''),
				family,
				category: f.category,
				kind: f.cloudId ? ('synced' as const) : ('local' as const),
				remove: i === 0 ? () => removeUploaded(f) : undefined
			}))
		)
	]);

	const knownFamilies = $derived(new Set(available.map((f) => f.family)));

	const KIND_ROWS = $derived<{ kind: DefaultFontKind; label: string; category: CatalogFontCategory }[]>([
		{ kind: 'latin', label: t('英文'), category: 'latin' },
		{ kind: 'ja', label: t('和文'), category: 'ja' },
		{ kind: 'math', label: t('数式'), category: 'math' }
	])

	/** その分類に合うフォントを先に、それ以外を後に並べる（同じ書体名は 1 つにまとめる） */
	function optionsFor(category: CatalogFontCategory): { primary: AvailableFont[]; others: AvailableFont[] } {
		const seen = new Set<string>();
		const unique = available.filter((f) => (seen.has(f.family) ? false : (seen.add(f.family), true)));
		return {
			primary: unique.filter((f) => f.category === category),
			others: unique.filter((f) => f.category !== category)
		};
	}

	function selectValue(kind: DefaultFontKind): string {
		if (customKind === kind) return '__custom__';
		const v = preferences.defaultFonts[kind];
		return !v ? '' : knownFamilies.has(v) ? v : '__custom__';
	}

	const preamble = $derived(buildFontPreamble(preferences.defaultFonts));

	async function refresh() {
		try {
			userFonts = await syncResidentFontsWithCloud();
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		refresh();
		if (!preferences.loaded) preferences.load();
	});

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			copied = text;
			setTimeout(() => {
				if (copied === text) copied = '';
			}, 1500);
		} catch {
			toast.error(t('コピーできませんでした。'));
		}
	}

	async function removeUploaded(font: UserFont) {
		const ok = await dialogs.confirm({
			title: t`「${font.family}」を削除しますか？`,
			message: font.cloudId ? t('サーバーに保存したコピーも削除され、他の端末でも使えなくなります。') : undefined,
			confirmLabel: t('削除'),
			danger: true
		});
		if (!ok) return;
		try {
			await deleteUserFont(font.id);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('削除できませんでした。'));
			return;
		}
		await refresh();
		onFontsChanged?.();
	}

	function confirmSync(files: File[]): Promise<boolean> {
		return dialogs.confirm({
			title: t('フォントをサーバーに保存して同期しますか？'),
			message: [
				files.map((f) => f.name).join('\n'),
				t('フォントファイルはサーバーに複製され、他の端末にもダウンロードされます。ライセンスがサーバーへの保存と複数端末での利用を許可しているか確認してください。'),
				t('OS に付属するフォント（macOS の筑紫丸ゴシックやヒラギノなど）は同期せず、「このブラウザのみ」で追加してください。')
			].join('\n\n'),
			confirmLabel: t('確認して同期')
		});
	}

	/** 選択・ドロップされたフォントを順に追加する（使えないファイルは飛ばして理由を表示する） */
	async function addFonts(files: File[]) {
		if (files.length === 0 || uploading) return;
		const sync = session.state.authenticated && target === 'sync';
		const category = addCategory;
		uploading = true;
		const added: string[] = [];
		try {
			const usable = files.filter((file) => {
				const problem = !FONT_FILE_RE.test(file.name)
					? t('.ttf / .otf / .ttc / .otc ファイルを選択してください。')
					: file.size > MAX_FILE_BYTES
						? t('1 ファイルあたりの上限（15 MB）を超えています。')
						: null;
				if (problem) toast.error(`${file.name}: ${problem}`);
				return !problem;
			});
			if (usable.length === 0 || (sync && !(await confirmSync(usable)))) return;
			for (const file of usable) {
				try {
					added.push((await addUserFont(file, category, { sync })).family);
				} catch (err) {
					toast.error(t`${file.name}: ${err instanceof Error ? err.message : t('追加に失敗しました。')}`);
				}
			}
			if (added.length === 0) return;
			await refresh();
			onFontsChanged?.();
			toast.success(added.length === 1 ? t`「${added[0]}」を追加しました。` : t`${added.length} 件のフォントを追加しました。`);
		} finally {
			uploading = false;
		}
	}

	function onFileChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		addFonts(files);
	}

	function onDragOver(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragOver = true;
	}

	function onDragLeave(e: DragEvent) {
		if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) dragOver = false;
	}

	function onDrop(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragOver = false;
		addFonts(Array.from(e.dataTransfer.files));
	}

	async function saveDefault(kind: DefaultFontKind, value: string | null): Promise<boolean> {
		savingDefault = true;
		try {
			await preferences.setDefaultFonts({ ...preferences.defaultFonts, [kind]: value });
			return true;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('保存に失敗しました。'));
			return false;
		} finally {
			savingDefault = false;
		}
	}

	function onSelectDefault(kind: DefaultFontKind, e: Event) {
		const value = (e.currentTarget as HTMLSelectElement).value;
		if (value === '__custom__') {
			customKind = kind;
			customFamily = preferences.defaultFonts[kind] ?? '';
			return;
		}
		if (customKind === kind) customKind = null;
		saveDefault(kind, value || null);
	}

	async function saveCustom(kind: DefaultFontKind) {
		if (await saveDefault(kind, customFamily)) customKind = null;
	}
</script>

<!-- 狙いを外してもブラウザがファイルを開かないよう、全体でドロップを受け付ける -->
<div class="fm" role="group" aria-label={t('フォント')} ondragover={onDragOver} ondragleave={onDragLeave} ondrop={onDrop}>
	<section class="block">
		<header>
			<h3>{t('新規プロジェクトの既定フォント')}</h3>
			<p class="field-hint">
				{t('新しく作るプロジェクトの main.typ の先頭に書かれます。テンプレート側でフォントを決める場合は「指定しない」にしてください。')}
			</p>
		</header>
		<div class="kinds">
			{#each KIND_ROWS as row (row.kind)}
				{@const opts = optionsFor(row.category)}
				<div class="kind-row">
					<label class="kind-label" for="default-font-{row.kind}">{row.label}</label>
					<div class="kind-controls">
						<select
							id="default-font-{row.kind}"
							class="select"
							value={selectValue(row.kind)}
							onchange={(e) => onSelectDefault(row.kind, e)}
							disabled={savingDefault}
						>
							<option value="">{t('指定しない')}</option>
							<optgroup label={t`${row.label}向け`}>
								{#each opts.primary as f (f.key)}
									<option value={f.family}>{f.label === f.family ? f.family : `${f.label} (${f.family})`}</option>
								{/each}
							</optgroup>
							{#if opts.others.length > 0}
								<optgroup label={t('その他')}>
									{#each opts.others as f (f.key)}
										<option value={f.family}>{f.label === f.family ? f.family : `${f.label} (${f.family})`}</option>
									{/each}
								</optgroup>
							{/if}
							<option value="__custom__">{t('フォント名を直接入力…')}</option>
						</select>
						{#if selectValue(row.kind) === '__custom__'}
							<form
								class="custom"
								onsubmit={(e) => {
									e.preventDefault();
									saveCustom(row.kind);
								}}
							>
								{#if customKind === row.kind}
									<input class="input" bind:value={customFamily} placeholder={t('例: Noto Serif JP')} aria-label={t`${row.label}のフォント名`} />
									<Button type="submit" size="sm" loading={savingDefault}>{t('保存')}</Button>
								{:else}
									<code class="custom-value">{preferences.defaultFonts[row.kind]}</code>
									<Button
										size="sm"
										onclick={() => {
											customKind = row.kind;
											customFamily = preferences.defaultFonts[row.kind] ?? '';
										}}>{t('変更')}</Button
									>
								{/if}
							</form>
						{/if}
					</div>
				</div>
			{/each}
		</div>
		<div class="preamble">
			<span class="field-hint">{t('書き込まれる内容')}</span>
			{#if preamble}
				<pre>{preamble}</pre>
			{:else}
				<p class="field-hint">{t('（何も書かれません。main.typ は空になります）')}</p>
			{/if}
		</div>
		{#if !session.state.authenticated}
			<p class="field-hint">{t('未サインインのため、このブラウザにだけ保存されます。')}</p>
		{/if}
	</section>

	<section class="block">
		<header>
			<h3>{t('使えるフォント')}</h3>
			<p class="field-hint">{t('名前をクリックでフォント名をコピー')}</p>
		</header>
		{#if loading}
			<div class="state"><Spinner /> {t('読み込み中…')}</div>
		{:else}
			<ul class="list">
				{#each available as f (f.key)}
					<li>
						<button type="button" class="font-name" onclick={() => copy(f.family)} title={t('フォント名をコピー')}>
							<span class="label">{f.label}</span>
							<code>{f.family}</code>
							<span class="note">{KIND_ROWS.find((k) => k.category === f.category)?.label}</span>
							{#if f.note}<span class="note">{f.note}</span>{/if}
							{#if copied === f.family}<Check size={13} aria-label={t('コピーしました')} />{:else}<Copy size={13} aria-hidden={true} />{/if}
						</button>
						<Badge tone={f.kind === 'builtin' ? 'neutral' : 'accent'}>{f.kind === 'builtin' ? t('標準') : f.kind === 'synced' ? t('同期') : t('このブラウザのみ')}</Badge>
						{#if f.remove}
							<IconButton icon={Trash2} label={t`${f.label} を削除`} size="sm" tone="danger" onclick={f.remove} />
						{:else}
							<span class="icon-spacer"></span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		<div class="upload" class:drop={dragOver}>
			{#if session.state.authenticated}
				<SegmentedControl
					label={t('追加するフォントの保存先')}
					size="sm"
					value={target}
					onChange={(v) => (target = v)}
					disabled={uploading}
					options={[
						{ value: 'local', label: t('このブラウザのみ') },
						{ value: 'sync', label: t('他の端末と同期') }
					]}
				/>
			{/if}
			<SegmentedControl
				label={t('追加するフォントの分類')}
				size="sm"
				value={addCategory}
				onChange={(v) => (addCategory = v)}
				disabled={uploading}
				options={KIND_ROWS.map((k) => ({ value: k.category, label: k.label }))}
			/>
			<input bind:this={fileInput} type="file" accept=".ttf,.otf,.ttc,.otc" multiple hidden onchange={onFileChange} />
			<Button size="sm" icon={Upload} loading={uploading} onclick={() => fileInput?.click()}>
				{t('手持ちのフォントを追加（.ttf / .otf / .ttc / .otc）')}
			</Button>
			<span class="field-hint">{t('ここにドロップしても追加できます。')}</span>
			{#if session.state.authenticated && target === 'sync'}
				<span class="field-hint">{t('サーバーにも保存され、他の端末でも使えます。')}</span>
			{:else}
				<span class="field-hint">{t('このブラウザにだけ保存され、サーバーには送信されません。')}</span>
			{/if}
		</div>
	</section>

	<details class="licenses">
		<summary>{t('フォントのライセンスと権利表記')}</summary>
		<ul>
			{#each BUILTIN_FONTS as b (b.id)}
				<li>
					<strong>{t(b.label)}</strong> — <a href={b.licenseUrl} target="_blank" rel="noopener noreferrer">{b.licenseName}</a>
					<p>{b.copyright}</p>
				</li>
			{/each}
			{#each DISTRIBUTED_FONTS as d (d.id)}
				<li>
					<strong>{t(d.label)}</strong> v{d.version} —
					<a href={d.licenseUrl} target="_blank" rel="noopener noreferrer">{d.licenseName}</a>
					・<a href={d.sourceUrl} target="_blank" rel="noopener noreferrer">{t('配布元')}</a>
					<p>{d.copyright}</p>
				</li>
			{/each}
		</ul>
		<p class="notices">
			{t('組み込みのフォント・コンパイラなどの権利表記は')}
			<a href="/third-party-notices.txt" target="_blank" rel="noopener noreferrer">third-party-notices.txt</a>{t('にまとめています。')}
		</p>
	</details>
</div>

<style>
	.fm {
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.block header {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	h3 {
		font-size: var(--fs-md);
		font-weight: 600;
	}

	.kinds {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.kind-row {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.kind-label {
		width: 3em;
		flex: none;
		font-weight: 500;
	}

	.kind-controls {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.kind-controls .select {
		min-width: 260px;
		max-width: 100%;
	}

	.custom {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.custom-value {
		color: var(--text);
	}

	.preamble {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.preamble pre {
		margin: 0;
		padding: 8px 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--surface-2);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		white-space: pre-wrap;
		word-break: break-all;
	}

	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	.list li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 8px 6px 12px;
		border-bottom: 1px solid var(--border);
	}

	.list li:last-child {
		border-bottom: none;
	}

	.font-name {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 2px 0;
		border: none;
		background: none;
		text-align: left;
		color: var(--text);
	}

	.font-name :global(svg) {
		flex: none;
		color: var(--text-subtle);
		opacity: 0;
	}

	.font-name:hover :global(svg),
	.font-name:focus-visible :global(svg) {
		opacity: 1;
	}

	.label {
		font-weight: 500;
	}

	code {
		color: var(--text-muted);
		font-size: var(--fs-sm);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.note {
		color: var(--text-subtle);
		font-size: var(--fs-xs);
		white-space: nowrap;
	}

	.icon-spacer {
		width: var(--control-h-sm);
		flex: none;
	}

	.upload {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
		padding: 12px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius);
	}

	.upload.drop {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.state {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
	}

	.licenses summary {
		cursor: pointer;
		color: var(--text-muted);
		font-size: var(--fs-sm);
	}

	.licenses ul {
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: var(--fs-sm);
	}

	.licenses .notices {
		margin-top: 10px;
		font-size: var(--fs-sm);
	}

	.licenses p {
		color: var(--text-subtle);
		font-size: var(--fs-xs);
	}
</style>
