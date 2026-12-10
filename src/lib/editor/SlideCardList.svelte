<script lang="ts">
	import { ArrowDown, ArrowUp, Ellipsis, GripVertical, Pencil, Plus, Trash2, Settings2 } from '@lucide/svelte';
	import Editor from '#lib/components/Editor.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import { getCardTitle } from '#lib/slideParser.ts';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { t } from '#lib/ui/i18n.svelte.ts';
	import type { ProjectSession } from './projectSession.svelte';

	let {
		session,
		pageSpans = []
	}: {
		session: ProjectSession;
		/** スライド番号（0 始まり）ごとのページ数。はみ出して複数ページになったカードを示す */
		pageSpans?: number[];
	} = $props();

	const cards = $derived(session.deck.cards);
	const slideTotal = $derived(cards.filter((c) => c.kind === 'slide').length);

	let dragIndex = $state<number | null>(null);
	let dropIndex = $state<number | null>(null);
	let listEl = $state<HTMLDivElement>();

	function slideNumber(index: number): number {
		return cards.slice(0, index + 1).filter((c) => c.kind === 'slide').length;
	}

	/** 名前・見出しがなく既定の「スライド N」になる場合は、表示言語に合わせる */
	function cardTitle(card: (typeof cards)[number], idx: number): string {
		const title = getCardTitle(card, slideNumber(idx) - 1, session.deck.dialect);
		const m = title.match(/^スライド (\d+)$/);
		return m ? t`スライド ${m[1]}` : title;
	}

	function minIndex(): number {
		// 先頭の共通設定カードは常にあり、動かせない
		return cards[0]?.kind === 'raw' ? 1 : 0;
	}

	function menuFor(index: number): MenuItem[] {
		const card = cards[index];
		return [
			{
				label: t('上へ移動'),
				icon: ArrowUp,
				disabled: index <= minIndex(),
				onSelect: () => session.moveCard(index, index - 1)
			},
			{
				label: t('下へ移動'),
				icon: ArrowDown,
				disabled: index >= cards.length - 1 || (card.kind === 'raw' && index === 0),
				onSelect: () => session.moveCard(index, index + 1)
			},
			{ label: t('この下にスライドを追加'), icon: Plus, onSelect: () => addAfter(index) },
			{
				label: t('スライド名を変更'),
				icon: Pencil,
				disabled: card.kind !== 'slide',
				onSelect: () => renameCard(index)
			},
			{ separator: true },
			{
				label: t('削除'),
				icon: Trash2,
				danger: true,
				disabled:
					(card.kind === 'slide' && slideTotal <= 1) || (index === 0 && card.kind === 'raw' && card.content === ''),
				onSelect: () => session.deleteCard(index)
			}
		];
	}

	async function renameCard(index: number) {
		const card = cards[index];
		if (!card || card.kind !== 'slide') return;
		const next = await dialogs.prompt({
			title: t('スライド名を変更'),
			label: t('スライド名'),
			message: t('空にすると見出しから自動で付きます。'),
			defaultValue: session.cardName(card.id) ?? '',
			confirmLabel: t('変更')
		});
		if (next !== null) session.renameCard(card.id, next);
	}

	async function addAfter(index: number) {
		const id = session.addSlideAfter(index);
		// 追加したカードへスクロール
		requestAnimationFrame(() => {
			listEl?.querySelector(`[data-card-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		});
	}

	function onDragStart(e: DragEvent, index: number) {
		dragIndex = index;
		e.dataTransfer?.setData('text/plain', String(index));
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	function onDragOver(e: DragEvent, index: number) {
		if (dragIndex === null) return;
		e.preventDefault();
		dropIndex = Math.max(minIndex(), index);
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		if (dragIndex !== null && dropIndex !== null && dragIndex !== dropIndex) {
			session.moveCard(dragIndex, dropIndex);
		}
		dragIndex = null;
		dropIndex = null;
	}
</script>

<div class="cards-pane">
	<div class="toolbar">
		<span class="summary">{t('{n} 枚のスライド', { n: slideTotal })}</span>
		<Button size="sm" icon={Plus} onclick={() => addAfter(cards.length - 1)}>{t('スライドを追加')}</Button>
	</div>

	<div class="list" bind:this={listEl} role="list">
		{#each cards as card, idx (card.id)}
			{@const isRaw = card.kind === 'raw'}
			<div
				class="card"
				class:raw={isRaw}
				class:selected={card.id === session.selectedCardId}
				class:drop-target={dropIndex === idx && dragIndex !== idx}
				class:dragging={dragIndex === idx}
				role="listitem"
				data-card-id={card.id}
				onfocusin={() => (session.selectedCardId = card.id)}
				ondragover={(e) => onDragOver(e, idx)}
				ondrop={onDrop}
			>
				<header class="card-head">
					{#if !isRaw}
						<span
							class="grip"
							draggable="true"
							role="button"
							tabindex="-1"
							aria-label={t('ドラッグして並べ替え')}
							ondragstart={(e) => onDragStart(e, idx)}
							ondragend={() => {
								dragIndex = null;
								dropIndex = null;
							}}
						>
							<GripVertical size={14} aria-hidden={true} />
						</span>
						<span class="num">{slideNumber(idx)}</span>
					{:else}
						<span class="raw-icon"><Settings2 size={14} aria-hidden={true} /></span>
					{/if}
					<button
						type="button"
						class="title"
						onclick={() => (session.selectedCardId = card.id)}
						title={t('このスライドをプレビューに表示')}
						ondblclick={() => !isRaw && renameCard(idx)}
					>
						{isRaw ? (idx === 0 ? t('共通設定') : t('コード')) : cardTitle(card, idx)}
					</button>
					{#if !isRaw && (pageSpans[slideNumber(idx) - 1] ?? 1) > 1}
						<Badge tone="warning" title={t('内容が 1 枚に収まらず、続きのページが自動で追加されています')}>
							{t('{n} ページ', { n: pageSpans[slideNumber(idx) - 1] })}
						</Badge>
					{/if}
					<Menu items={menuFor(idx)} label={isRaw ? t('共通設定の操作') : t('スライド {n} の操作', { n: slideNumber(idx) })}>
						{#snippet trigger(props)}
							<button type="button" class="card-menu" {...props}>
								<Ellipsis size={15} aria-hidden={true} />
							</button>
						{/snippet}
					</Menu>
				</header>
				<div class="card-editor">
					<Editor
						compact
						label={isRaw ? t('共通設定のコード') : t('スライド {n} のコード', { n: slideNumber(idx) })}
						value={card.content}
						completion={() => session.completionData(session.entryFile)}
						onchange={(v) => session.updateCard(card.id, v)}
					/>
				</div>
			</div>
		{/each}
	</div>
</div>

<style>
	.cards-pane {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--bg);
	}

	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.summary {
		color: var(--text-muted);
		font-size: var(--fs-sm);
	}

	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.card {
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		transition:
			border-color 0.12s,
			box-shadow 0.12s;
	}

	.card.selected {
		border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent);
	}

	.card.raw {
		background: var(--surface-2);
	}

	.card.drop-target {
		box-shadow: 0 -3px 0 var(--accent);
	}

	.card.dragging {
		opacity: 0.5;
	}

	.card-head {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 6px 0 4px;
		border-bottom: 1px solid var(--border);
	}

	.grip {
		display: inline-flex;
		padding: 4px 2px;
		color: var(--text-subtle);
		cursor: grab;
	}

	.grip:active {
		cursor: grabbing;
	}

	.num {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 22px;
		height: 20px;
		padding: 0 5px;
		border-radius: var(--radius-sm);
		background: var(--surface-3);
		color: var(--text-muted);
		font-size: var(--fs-xs);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.selected .num {
		background: var(--accent);
		color: var(--accent-fg);
	}

	.raw-icon {
		display: inline-flex;
		padding: 0 4px;
		color: var(--text-subtle);
	}

	.title {
		flex: 1;
		min-width: 0;
		padding: 2px 4px;
		border: none;
		background: none;
		color: var(--text);
		font-weight: 500;
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.card-menu {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text-subtle);
	}

	.card-menu:hover {
		background: var(--surface-3);
		color: var(--text);
	}

	.card-editor {
		max-height: 420px;
		overflow: auto;
		border-radius: 0 0 var(--radius) var(--radius);
	}
</style>
