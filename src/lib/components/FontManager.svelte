<script lang="ts">
	import { onMount } from 'svelte';
	import { Copy, Check, Trash2, Upload } from '@lucide/svelte';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { BUILTIN_FONTS, DISTRIBUTED_FONTS } from '#lib/fontCatalog.ts';
	import {
		addUserFont,
		deleteUserFont,
		syncResidentFontsWithCloud,
		type UserFont
	} from '#lib/userFonts.ts';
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
	let copied = $state('');
	let savingDefault = $state(false);
	let customFamily = $state('');
	let fileInput = $state<HTMLInputElement>();

	const uploadedFonts = $derived(userFonts.filter((f) => f.source !== 'catalog'));

	interface AvailableFont {
		key: string;
		label: string;
		family: string;
		kind: '標準' | 'アップロード';
		note?: string;
		remove?: () => Promise<void>;
	}

	const available = $derived<AvailableFont[]>([
		...BUILTIN_FONTS.map((b) => ({ key: `b:${b.id}`, label: b.label, family: b.family, kind: '標準' as const })),
		...DISTRIBUTED_FONTS.map((d) => ({
			key: `c:${d.id}`,
			label: d.label,
			family: d.family,
			kind: '標準' as const,
			note: `使うと自動で読み込み（${d.approxSizeLabel.replace(/^約 /, '').replace(/ \(.*\)$/, '')}）`
		})),
		...uploadedFonts.map((f) => ({
			key: `u:${f.id}`,
			label: f.fileName.replace(/\.(ttf|otf)$/i, ''),
			family: f.family,
			kind: 'アップロード' as const,
			remove: () => removeUploaded(f)
		}))
	]);

	const knownFamilies = $derived(new Set(available.map((f) => f.family)));
	const defaultSelectValue = $derived(
		!preferences.defaultFontFamily
			? ''
			: knownFamilies.has(preferences.defaultFontFamily)
				? preferences.defaultFontFamily
				: '__custom__'
	);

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
			toast.error('コピーできませんでした。');
		}
	}

	async function removeUploaded(font: UserFont) {
		const ok = await dialogs.confirm({
			title: `「${font.family}」を削除しますか？`,
			confirmLabel: '削除',
			danger: true
		});
		if (!ok) return;
		await deleteUserFont(font.id);
		await refresh();
		onFontsChanged?.();
	}

	async function upload(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (!/\.(ttf|otf)$/i.test(file.name)) {
			toast.error('.ttf または .otf ファイルを選択してください。');
			return;
		}
		if (file.size > MAX_FILE_BYTES) {
			toast.error('1 ファイルあたりの上限（15 MB）を超えています。');
			return;
		}
		uploading = true;
		try {
			const added = await addUserFont(file, 'latin');
			await refresh();
			onFontsChanged?.();
			toast.success(`「${added.family}」を追加しました。`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : `追加に失敗しました: ${String(err)}`);
		} finally {
			uploading = false;
		}
	}

	async function saveDefault(value: string | null) {
		savingDefault = true;
		try {
			await preferences.setDefaultFontFamily(value);
			toast.success(value ? `新規プロジェクトの既定フォントを「${value}」にしました。` : '既定フォントを標準に戻しました。');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : '保存に失敗しました。');
		} finally {
			savingDefault = false;
		}
	}

	function onSelectDefault(e: Event) {
		const value = (e.currentTarget as HTMLSelectElement).value;
		if (value === '__custom__') {
			customFamily = preferences.defaultFontFamily ?? '';
			return;
		}
		saveDefault(value || null);
	}
</script>

<div class="fm">
	<section class="block">
		<header>
			<h3>新規プロジェクトの既定フォント</h3>
			<p class="field-hint">新しく作るプロジェクトの main.typ の先頭に指定されます。</p>
		</header>
		<div class="default-row">
			<select class="select" value={defaultSelectValue} onchange={onSelectDefault} disabled={savingDefault} aria-label="既定フォント">
				<option value="">標準（Libertinus Serif + IPAex明朝）</option>
				{#each available as f (f.key)}
					<option value={f.family}>{f.label}（{f.family}）</option>
				{/each}
				<option value="__custom__">フォント名を直接入力…</option>
			</select>
			{#if defaultSelectValue === '__custom__' || customFamily}
				<form
					class="custom"
					onsubmit={(e) => {
						e.preventDefault();
						saveDefault(customFamily);
					}}
				>
					<input class="input" bind:value={customFamily} placeholder="例: Noto Serif JP" aria-label="フォント名" />
					<Button type="submit" size="sm" loading={savingDefault}>保存</Button>
				</form>
			{/if}
		</div>
		{#if !session.state.authenticated}
			<p class="field-hint">未サインインのため、このブラウザにだけ保存されます。</p>
		{/if}
	</section>

	<section class="block">
		<header>
			<h3>使えるフォント</h3>
			<p class="field-hint">名前をクリックでフォント名をコピー</p>
		</header>
		{#if loading}
			<div class="state"><Spinner /> 読み込み中…</div>
		{:else}
			<ul class="list">
				{#each available as f (f.key)}
					<li>
						<button type="button" class="font-name" onclick={() => copy(f.family)} title="フォント名をコピー">
							<span class="label">{f.label}</span>
							<code>{f.family}</code>
							{#if f.note}<span class="note">{f.note}</span>{/if}
							{#if copied === f.family}<Check size={13} aria-label="コピーしました" />{:else}<Copy size={13} aria-hidden={true} />{/if}
						</button>
						<Badge tone={f.kind === '標準' ? 'neutral' : 'accent'}>{f.kind}</Badge>
						{#if f.remove}
							<IconButton icon={Trash2} label="{f.label} を削除" size="sm" tone="danger" onclick={f.remove} />
						{:else}
							<span class="icon-spacer"></span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		<div class="upload">
			<input bind:this={fileInput} type="file" accept=".ttf,.otf" hidden onchange={upload} />
			<Button size="sm" icon={Upload} loading={uploading} onclick={() => fileInput?.click()}>
				手持ちのフォントを追加（.ttf / .otf）
			</Button>
			{#if session.state.authenticated}
				<span class="field-hint">アカウントに保存され、他のブラウザでも使えます。</span>
			{:else}
				<span class="field-hint">このブラウザに保存されます。</span>
			{/if}
		</div>
	</section>

	<details class="licenses">
		<summary>フォントのライセンスと権利表記</summary>
		<ul>
			{#each BUILTIN_FONTS as b (b.id)}
				<li>
					<strong>{b.label}</strong> — <a href={b.licenseUrl} target="_blank" rel="noopener noreferrer">{b.licenseName}</a>
					<p>{b.copyright}</p>
				</li>
			{/each}
			{#each DISTRIBUTED_FONTS as d (d.id)}
				<li>
					<strong>{d.label}</strong> v{d.version} —
					<a href={d.licenseUrl} target="_blank" rel="noopener noreferrer">{d.licenseName}</a>
					・<a href={d.sourceUrl} target="_blank" rel="noopener noreferrer">配布元</a>
					<p>{d.copyright}</p>
				</li>
			{/each}
		</ul>
		<p class="notices">
			組み込みのフォント・コンパイラなどの権利表記は
			<a href="/third-party-notices.txt" target="_blank" rel="noopener noreferrer">third-party-notices.txt</a> にまとめています。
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

	.default-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.default-row .select {
		min-width: 260px;
		max-width: 100%;
	}

	.custom {
		display: flex;
		gap: 6px;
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
