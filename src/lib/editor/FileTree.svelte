<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { downloadBlob } from '#lib/client/download.ts';
	import {
		ChevronRight,
		Download,
		Ellipsis,
		File as FileIcon,
		FilePlus,
		FileText,
		Folder,
		FolderOpen,
		FolderPlus,
		Image,
		Pencil,
		Play,
		Trash2,
		Upload,
		Pin
	} from '@lucide/svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import type { ProjectFile } from '#lib/storage/index.ts';
	import { browserFileToProjectFile } from '#lib/preloadFiles.ts';
	import { basename, dirname, normalizeProjectPath } from '#lib/paths.ts';
	import { isImagePath } from '#lib/fileTypes.ts';
	import type { FileRef, FileScope, ProjectSession } from './projectSession.svelte';

	let { session }: { session: ProjectSession } = $props();

	let collapsed = $state(new Set<string>());
	let preloadOpen = $state(false);
	let dragOver = $state<FileScope | null>(null);
	let uploadInput = $state<HTMLInputElement>();
	let uploadScope: FileScope = 'files';
	let uploadDir = '';

	interface TreeNode {
		name: string;
		path: string;
		file?: ProjectFile;
		children: TreeNode[];
	}

	function buildTree(files: ProjectFile[], folders: string[]): TreeNode[] {
		const root: TreeNode = { name: '', path: '', children: [] };
		// フォルダ（parts をすべてたどる）とファイル（最後の要素はファイル）を同じ木に入れる
		const descend = (parts: string[]) => {
			let node = root;
			for (let i = 0; i < parts.length; i += 1) {
				const dirPath = parts.slice(0, i + 1).join('/');
				let child = node.children.find((c) => !c.file && c.path === dirPath);
				if (!child) {
					child = { name: parts[i], path: dirPath, children: [] };
					node.children.push(child);
				}
				node = child;
			}
			return node;
		};
		for (const dir of folders) descend(dir.split('/'));
		for (const file of files) {
			const parts = file.path.split('/');
			descend(parts.slice(0, -1)).children.push({ name: parts[parts.length - 1], path: file.path, file, children: [] });
		}
		const sort = (nodes: TreeNode[]) => {
			nodes.sort((a, b) => {
				if (!a.file !== !b.file) return a.file ? 1 : -1; // フォルダを先に
				return a.name.localeCompare(b.name, 'ja');
			});
			nodes.forEach((n) => sort(n.children));
		};
		sort(root.children);
		return root.children;
	}

	const fileTree = $derived(buildTree(session.list('files'), session.folders('files')));
	const preloadTree = $derived(buildTree(session.list('preload'), session.folders('preload')));
	const preloadCount = $derived(session.list('preload').length);

	// 開いているファイルが折りたたまれたフォルダ内にある場合は展開する
	$effect(() => {
		const dir = dirname(session.active.path);
		if (!dir) return;
		const parts = dir.split('/');
		let changed = false;
		const next = new Set(collapsed);
		for (let i = 1; i <= parts.length; i += 1) {
			const key = `${session.active.scope}:${parts.slice(0, i).join('/')}`;
			if (next.delete(key)) changed = true;
		}
		if (changed) collapsed = next;
		if (session.active.scope === 'preload' && !preloadOpen) preloadOpen = true;
	});

	function toggleFolder(scope: FileScope, path: string) {
		const key = `${scope}:${path}`;
		const next = new Set(collapsed);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		collapsed = next;
	}

	function isActive(scope: FileScope, path: string) {
		return session.active.scope === scope && session.active.path === path;
	}

	/* ---------------- 操作 ---------------- */

	function validatePath(scope: FileScope, current?: string) {
		return (raw: string) => {
			const path = normalizeProjectPath(raw);
			if (!path) return t('使用できない文字（.. や : など）が含まれているか、空です。');
			if (path !== current && (session.exists(scope, path) || session.folderExists(scope, path))) {
				return t('同じ名前のファイルまたはフォルダがすでにあります。');
			}
			return null;
		};
	}

	/** フォルダを展開した状態にする（祖先も含む） */
	function expand(scope: FileScope, path: string) {
		const next = new Set(collapsed);
		const parts = path.split('/');
		for (let i = 1; i <= parts.length; i += 1) next.delete(`${scope}:${parts.slice(0, i).join('/')}`);
		collapsed = next;
		if (scope === 'preload') preloadOpen = true;
	}

	async function newFolder(scope: FileScope, dir = '') {
		const suggested = `${dir ? `${dir}/` : ''}${t('新しいフォルダ')}`;
		const raw = await dialogs.prompt({
			title: t('新しいフォルダ'),
			message: t('「/」で入れ子のフォルダも作れます。'),
			label: t('フォルダ名'),
			defaultValue: suggested,
			selectRange: [dir ? dir.length + 1 : 0, suggested.length],
			confirmLabel: t('作成'),
			validate: validatePath(scope)
		});
		if (raw === null) return;
		const path = normalizeProjectPath(raw)!;
		await session.createFolder(scope, path);
		expand(scope, path);
	}

	async function renameFolder(scope: FileScope, path: string) {
		const name = basename(path);
		const raw = await dialogs.prompt({
			title: t('フォルダの名前を変更'),
			label: t('フォルダ名（場所も変更できます）'),
			defaultValue: path,
			selectRange: [path.length - name.length, path.length],
			confirmLabel: t('変更'),
			validate: (value) => {
				const next = normalizeProjectPath(value);
				if (next && next !== path && (next + '/').startsWith(path + '/')) return t('フォルダを自分自身の中には移動できません。');
				return validatePath(scope, path)(value);
			}
		});
		if (raw === null) return;
		const next = normalizeProjectPath(raw)!;
		if (next === path) return;
		try {
			await session.renameFolder(scope, path, next);
			expand(scope, next);
			if (scope === 'files' && session.list('files').some((f) => f.path.startsWith(`${next}/`) && f.path.endsWith('.typ'))) {
				toast.info(t('#import / #include のパスは自動で書き換わりません。'));
			}
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('名前を変更できませんでした。'));
		}
	}

	async function removeFolder(scope: FileScope, path: string) {
		const count = session.list(scope).filter((f) => f.path.startsWith(`${path}/`)).length;
		const ok = await dialogs.confirm({
			title: t`フォルダ「${basename(path)}」を削除しますか？`,
			message: count > 0 ? t`中の ${count} 個のファイルもすべて削除されます。` : t('空のフォルダです。'),
			confirmLabel: t('削除'),
			danger: true
		});
		if (!ok) return;
		try {
			await session.deleteFolder(scope, path);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('削除できませんでした。'));
		}
	}

	async function newFile(scope: FileScope, dir = '') {
		const suggested = `${dir ? `${dir}/` : ''}${scope === 'preload' ? 'local.typ' : 'untitled.typ'}`;
		const stemEnd = suggested.lastIndexOf('.');
		const raw = await dialogs.prompt({
			title: scope === 'preload' ? t('新しいプリロードファイル') : t('新しいファイル'),
			message: t('「/」でフォルダを指定できます。'),
			label: t('ファイル名'),
			defaultValue: suggested,
			selectRange: [dir ? dir.length + 1 : 0, stemEnd > 0 ? stemEnd : suggested.length],
			confirmLabel: t('作成'),
			validate: validatePath(scope)
		});
		if (raw === null) return;
		await session.createFile(scope, normalizeProjectPath(raw)!);
	}

	function pickUpload(scope: FileScope, dir = '') {
		uploadScope = scope;
		uploadDir = dir;
		uploadInput?.click();
	}

	async function importBrowserFiles(scope: FileScope, list: File[], dir = '') {
		if (list.length === 0) return;
		const files: ProjectFile[] = [];
		for (const f of list) {
			const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
			const path = normalizeProjectPath(`${dir ? `${dir}/` : ''}${rel}`);
			if (!path) {
				toast.error(t`「${f.name}」は使用できない名前のため追加できませんでした。`);
				continue;
			}
			files.push(await browserFileToProjectFile(f, path));
		}

		const entry = session.entryFile;
		const blocked = files.filter((f) => scope === 'files' && f.path === entry && f.kind !== 'text');
		if (blocked.length > 0) {
			toast.error(t`エントリファイル「${entry}」をテキスト以外で置き換えることはできません。`);
		}
		const accepted = files.filter((f) => !blocked.includes(f));
		const overwrites = accepted.filter((f) => session.exists(scope, f.path));
		if (overwrites.length > 0) {
			const ok = await dialogs.confirm({
				title: t('同じ名前のファイルを上書きしますか？'),
				message: overwrites.map((f) => f.path).join('\n'),
				confirmLabel: t('上書き'),
				danger: true
			});
			if (!ok) return;
		}
		if (accepted.length === 0) return;
		await session.addFiles(scope, accepted);
		toast.success(t`${accepted.length} 件のファイルを追加しました。`);
	}

	async function onUploadChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const list = Array.from(input.files ?? []);
		input.value = '';
		await importBrowserFiles(uploadScope, list, uploadDir);
	}

	async function onDrop(e: DragEvent, scope: FileScope) {
		e.preventDefault();
		dragOver = null;
		const list = Array.from(e.dataTransfer?.files ?? []);
		await importBrowserFiles(scope, list);
	}

	async function rename(ref: FileRef) {
		const name = basename(ref.path);
		const dot = name.lastIndexOf('.');
		const offset = ref.path.length - name.length;
		const raw = await dialogs.prompt({
			title: t('名前を変更'),
			label: t('ファイル名（フォルダも変更できます）'),
			defaultValue: ref.path,
			selectRange: [offset, offset + (dot > 0 ? dot : name.length)],
			confirmLabel: t('変更'),
			validate: validatePath(ref.scope, ref.path)
		});
		if (raw === null) return;
		const next = normalizeProjectPath(raw)!;
		if (next === ref.path) return;
		await session.renameFile(ref, next);
		if (ref.scope === 'files' && ref.path.endsWith('.typ')) {
			toast.info(t('#import / #include のパスは自動で書き換わりません。'));
		}
	}

	async function remove(ref: FileRef) {
		const ok = await dialogs.confirm({
			title: t`「${basename(ref.path)}」を削除しますか？`,
			message: ref.path,
			confirmLabel: t('削除'),
			danger: true
		});
		if (!ok) return;
		await session.deleteFile(ref);
	}

	function download(ref: FileRef) {
		const file = session.find(ref);
		if (!file) return;
		const content = file.kind === 'text' ? (isActive(ref.scope, ref.path) ? session.source : file.content) : file.content;
		const blob =
			file.kind === 'text'
				? new Blob([content as string], { type: 'text/plain;charset=utf-8' })
				: new Blob([new Uint8Array(file.content)], { type: file.mimeType });
		downloadBlob(blob, basename(ref.path));
	}

	function fileMenu(scope: FileScope, file: ProjectFile): MenuItem[] {
		const ref = { scope, path: file.path };
		const isEntry = scope === 'files' && file.path === session.entryFile;
		const items: MenuItem[] = [{ label: t('名前を変更'), icon: Pencil, onSelect: () => rename(ref) }];
		if (scope === 'files' && file.kind === 'text' && file.path.endsWith('.typ') && !isEntry) {
			items.push({ label: t('コンパイルの起点にする'), icon: Play, onSelect: () => session.setEntry(file.path) });
		}
		items.push({ label: t('ダウンロード'), icon: Download, onSelect: () => download(ref) });
		items.push({ separator: true });
		items.push({
			label: t('削除'),
			icon: Trash2,
			danger: true,
			disabled: isEntry,
			hint: isEntry ? t('起点ファイル') : undefined,
			onSelect: () => remove(ref)
		});
		return items;
	}

	function folderMenu(scope: FileScope, path: string): MenuItem[] {
		const hasEntry = scope === 'files' && session.entryFile.startsWith(`${path}/`);
		return [
			{ label: t('このフォルダにファイルを作成'), icon: FilePlus, onSelect: () => newFile(scope, path) },
			{ label: t('このフォルダにフォルダを作成'), icon: FolderPlus, onSelect: () => newFolder(scope, path) },
			{ label: t('このフォルダにアップロード'), icon: Upload, onSelect: () => pickUpload(scope, path) },
			{ separator: true },
			{ label: t('名前を変更'), icon: Pencil, onSelect: () => renameFolder(scope, path) },
			{
				label: t('削除'),
				icon: Trash2,
				danger: true,
				disabled: hasEntry,
				hint: hasEntry ? t('起点ファイルを含む') : undefined,
				onSelect: () => removeFolder(scope, path)
			}
		];
	}

	function iconFor(file: ProjectFile) {
		if (file.kind === 'binary') return isImagePath(file.path) ? Image : FileIcon;
		return FileText;
	}
</script>

<input bind:this={uploadInput} type="file" multiple hidden onchange={onUploadChange} />

{#snippet tree(nodes: TreeNode[], scope: FileScope, depth: number)}
	<ul class="tree" role={depth === 0 ? 'tree' : 'group'}>
		{#each nodes as node (node.path)}
			{#if node.file}
				{@const file = node.file}
				{@const Icon = iconFor(file)}
				{@const isEntry = scope === 'files' && file.path === session.entryFile}
				<li role="treeitem" aria-selected={isActive(scope, file.path)} class="row-wrap">
					<div class="row" class:active={isActive(scope, file.path)} style:--depth={depth}>
						<button
							type="button"
							class="row-main"
							onclick={() => session.open({ scope, path: file.path })}
							title={file.path}
						>
							<Icon size={14} aria-hidden={true} />
							<span class="name">{node.name}</span>
							{#if isEntry}
								<span class="entry" title={t('コンパイルの起点（エントリファイル）')}>
									<Play size={10} aria-label={t('起点')} />
								</span>
							{/if}
						</button>
						<Menu items={fileMenu(scope, file)} label={t`${node.name} の操作`}>
							{#snippet trigger(props)}
								<button type="button" class="row-action" {...props}>
									<Ellipsis size={14} aria-hidden={true} />
								</button>
							{/snippet}
						</Menu>
					</div>
				</li>
			{:else}
				{@const open = !collapsed.has(`${scope}:${node.path}`)}
				<li role="treeitem" aria-expanded={open} aria-selected="false" class="row-wrap">
					<div class="row folder" style:--depth={depth}>
						<button type="button" class="row-main" onclick={() => toggleFolder(scope, node.path)}>
							<span class="chev" class:open><ChevronRight size={12} aria-hidden={true} /></span>
							{#if open}<FolderOpen size={14} aria-hidden={true} />{:else}<Folder size={14} aria-hidden={true} />{/if}
							<span class="name">{node.name}</span>
						</button>
						<Menu items={folderMenu(scope, node.path)} label={t`${node.name} フォルダの操作`}>
							{#snippet trigger(props)}
								<button type="button" class="row-action" {...props}>
									<Ellipsis size={14} aria-hidden={true} />
								</button>
							{/snippet}
						</Menu>
					</div>
					{#if open}
						{@render tree(node.children, scope, depth + 1)}
					{/if}
				</li>
			{/if}
		{/each}
	</ul>
{/snippet}

<div class="sidebar">
	<section
		class="section grow"
		class:drop={dragOver === 'files'}
		aria-label={t('ファイル')}
		ondragover={(e) => {
			if (!e.dataTransfer?.types.includes('Files')) return;
			e.preventDefault();
			dragOver = 'files';
		}}
		ondragleave={(e) => {
			if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dragOver = null;
		}}
		ondrop={(e) => onDrop(e, 'files')}
	>
		<header class="section-head">
			<span class="section-title">{t('ファイル')}</span>
			<div class="section-actions">
				<IconButton icon={FilePlus} label={t('新しいファイル')} size="sm" onclick={() => newFile('files')} />
				<IconButton icon={FolderPlus} label={t('新しいフォルダ')} size="sm" onclick={() => newFolder('files')} />
				<IconButton icon={Upload} label={t('ファイルをアップロード（ドラッグ＆ドロップも可）')} size="sm" onclick={() => pickUpload('files')} />
			</div>
		</header>
		<div class="scroll">
			{@render tree(fileTree, 'files', 0)}
			<p class="drop-hint">{t('画像などはここにドロップして追加できます')}</p>
		</div>
	</section>

	<section
		class="section preload"
		class:drop={dragOver === 'preload'}
		aria-label={t('プリロード')}
		ondragover={(e) => {
			if (!e.dataTransfer?.types.includes('Files')) return;
			e.preventDefault();
			dragOver = 'preload';
			preloadOpen = true;
		}}
		ondragleave={(e) => {
			if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dragOver = null;
		}}
		ondrop={(e) => onDrop(e, 'preload')}
	>
		<header class="section-head">
			<button
				type="button"
				class="section-toggle"
				aria-expanded={preloadOpen}
				onclick={() => (preloadOpen = !preloadOpen)}
				title={t('コンパイル時だけ読み込まれ、GitHub には Push されないファイル')}
			>
				<span class="chev" class:open={preloadOpen}><ChevronRight size={12} aria-hidden={true} /></span>
				<Pin size={12} aria-hidden={true} />
				<span class="section-title">{t('プリロード')}</span>
				{#if preloadCount > 0}<span class="count">{preloadCount}</span>{/if}
			</button>
			<div class="section-actions">
				<IconButton icon={FilePlus} label={t('新しいプリロードファイル')} size="sm" onclick={() => newFile('preload')} />
				<IconButton icon={FolderPlus} label={t('新しいプリロードフォルダ')} size="sm" onclick={() => newFolder('preload')} />
				<IconButton icon={Upload} label={t('プリロードファイルをアップロード')} size="sm" onclick={() => pickUpload('preload')} />
			</div>
		</header>
		{#if preloadOpen}
			<div class="scroll small">
				{#if preloadTree.length === 0}
					<p class="empty">{t('テンプレートや設定を置けます（Push されません）')}</p>
				{:else}
					{@render tree(preloadTree, 'preload', 0)}
				{/if}
			</div>
		{/if}
	</section>
</div>

<style>
	.sidebar {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--surface-2);
	}

	.section {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.section.grow {
		flex: 1;
	}

	.section.preload {
		border-top: 1px solid var(--border);
		max-height: 45%;
	}

	.section.drop {
		background: var(--accent-soft);
		box-shadow: inset 0 0 0 2px var(--accent);
	}

	.section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		height: 34px;
		padding: 0 6px 0 12px;
		flex: none;
	}

	.section-title {
		font-size: var(--fs-xs);
		font-weight: 600;
		letter-spacing: 0.04em;
		color: var(--text-muted);
	}

	.section-actions {
		display: flex;
		gap: 2px;
	}

	.section-toggle {
		display: flex;
		align-items: center;
		gap: 5px;
		margin-left: -4px;
		padding: 2px 4px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text-muted);
	}

	.section-toggle:hover {
		color: var(--text);
	}

	.count {
		padding: 0 5px;
		border-radius: 8px;
		background: var(--surface-3);
		font-size: var(--fs-xs);
		line-height: 16px;
	}

	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 6px 8px;
	}

	.tree {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.row {
		position: relative;
		display: flex;
		align-items: center;
		height: 28px;
		border-radius: var(--radius-sm);
		color: var(--text-muted);
	}

	.row:hover {
		background: var(--surface-3);
		color: var(--text);
	}

	.row.active {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}

	.row.active::before {
		content: '';
		position: absolute;
		left: 0;
		top: 5px;
		bottom: 5px;
		width: 2px;
		border-radius: 2px;
		background: var(--accent);
	}

	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		height: 100%;
		padding: 0 4px 0 calc(8px + var(--depth) * 14px);
		border: none;
		background: none;
		color: inherit;
		text-align: left;
		font-size: var(--fs-md);
	}

	.row-main :global(svg) {
		flex: none;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row.active .name {
		font-weight: 500;
	}

	.entry {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		border-radius: 3px;
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}

	.chev {
		display: inline-flex;
		transition: transform 0.12s;
		color: var(--text-subtle);
	}

	.chev.open {
		transform: rotate(90deg);
	}

	.row-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		margin-right: 2px;
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text-subtle);
		opacity: 0;
	}

	.row:hover .row-action,
	.row:focus-within .row-action,
	.row-action[aria-expanded='true'] {
		opacity: 1;
	}

	.row-action:hover {
		background: var(--surface);
		color: var(--text);
	}

	@media (hover: none) {
		.row-action {
			opacity: 1;
		}
	}

	.drop-hint,
	.empty {
		margin: 10px 8px 0;
		color: var(--text-subtle);
		font-size: var(--fs-xs);
		line-height: 1.5;
	}
</style>
