/** 端末側の状態。deleted は「この端末で削除した」記録で、stamp は削除した時刻 */
export interface LocalItem {
	stamp: number;
	deleted: boolean;
}

export interface RemoteItem {
	key: string;
	stamp: number;
	deleted: boolean;
}

/** 前回そろえたときの端末側とサーバー側の stamp */
export interface SyncedItem {
	l: number;
	r: number;
}

export type SyncActionType = 'upload' | 'download' | 'deleteRemote' | 'deleteLocal' | 'mark' | 'forget';

export interface SyncAction {
	type: SyncActionType;
	key: string;
	local?: LocalItem;
	remote?: RemoteItem;
}

/**
 * 何をすればそろうかを決める。食い違った場合は編集（削除）時刻の新しい方を採る。
 * 端末にないだけでは削除とみなさない（削除の記録がなければサーバーから取り直す）。
 */
export function planSync(
	local: Map<string, LocalItem>,
	remote: RemoteItem[],
	synced: Record<string, SyncedItem>
): SyncAction[] {
	const remoteByKey = new Map(remote.map((r) => [r.key, r]));
	const actions: SyncAction[] = [];
	for (const key of new Set([...local.keys(), ...remoteByKey.keys()])) {
		const l = local.get(key);
		const r = remoteByKey.get(key);
		const type = decide(l, r, synced[key]);
		if (type) actions.push({ type, key, local: l, remote: r });
	}
	return actions;
}

function decide(l?: LocalItem, r?: RemoteItem, k?: SyncedItem): SyncActionType | null {
	if (!r) return l ? (l.deleted ? 'forget' : 'upload') : null;
	if (!l) return r.deleted ? null : 'download';
	if (l.deleted && r.deleted) return 'forget';
	if (l.deleted === r.deleted) {
		if (k && k.l === l.stamp && k.r === r.stamp) return null;
		if (l.stamp === r.stamp) return 'mark';
	}
	if (l.stamp > r.stamp) return l.deleted ? 'deleteRemote' : 'upload';
	return r.deleted ? 'deleteLocal' : 'download';
}
