import { reparent } from '#lib/paths.ts';
import { notifyLocalChange } from '#lib/sync/changes.ts';
import { liftOut, normalizeFolderPath, sortFolders, withAncestors } from './folderPaths';

const LOCAL_KEY = 'typlanets-project-folders';
/** フォルダの一覧を最後に変えた時刻（同期で比べる） */
const CHANGED_KEY = 'typlanets-project-folders-changed';

/**
 * プロジェクト一覧を整理するフォルダ。入れ子は "親/子" のパスで表す。
 * どのフォルダに入っているかは Project.projectFolder が持ち、ここでは空のフォルダも残すための一覧と
 * 折りたたみ状態をこのブラウザ（localStorage）に保存する。
 */
class ProjectFolders {
	list = $state<string[]>([]);
	collapsed = $state<string[]>([]);

	/** 保存済みの一覧に、プロジェクトが実際に入っているフォルダを足す */
	load(used: string[]): void {
		const saved = this.read();
		this.list = sortFolders([...saved.list.map((f) => normalizeFolderPath(f) ?? ''), ...used]);
		this.collapsed = saved.collapsed.filter((f) => this.list.includes(f));
		this.save();
	}

	add(path: string): void {
		this.list = sortFolders([...this.list, path]);
		this.expand(path);
		this.changed();
	}

	/** 名前・場所の変更（サブフォルダも一緒に移る） */
	rename(from: string, to: string): void {
		this.list = sortFolders(this.list.map((f) => reparent(f, from, to)));
		this.collapsed = this.collapsed.map((f) => reparent(f, from, to));
		this.save();
		this.changed();
	}

	/** 削除（サブフォルダは 1 つ上に移る） */
	remove(path: string): void {
		this.list = sortFolders(this.list.map((f) => liftOut(f, path)));
		this.collapsed = this.collapsed.filter((f) => f !== path).map((f) => liftOut(f, path));
		this.save();
		this.changed();
	}

	/** 祖先も含めて開いた状態にする */
	expand(path: string): void {
		const open = withAncestors(path);
		this.collapsed = this.collapsed.filter((f) => !open.includes(f));
		this.save();
	}

	/** 保存されている一覧と、最後に変えた時刻 */
	snapshot(): { list: string[]; changedAt: number } {
		let changedAt = 0;
		try {
			changedAt = Number(localStorage.getItem(CHANGED_KEY)) || 0;
		} catch {}
		return { list: this.read().list, changedAt };
	}

	/** 同期で受け取った一覧に置き換える（折りたたみ状態はこのブラウザのまま） */
	replace(list: string[], changedAt: number): void {
		this.list = sortFolders(list.map((f) => normalizeFolderPath(f) ?? ''));
		this.collapsed = this.read().collapsed.filter((f) => this.list.includes(f));
		this.save();
		this.writeChangedAt(changedAt);
	}

	private changed(): void {
		this.writeChangedAt(Date.now());
		notifyLocalChange();
	}

	private writeChangedAt(value: number): void {
		try {
			localStorage.setItem(CHANGED_KEY, String(value));
		} catch {}
	}

	setCollapsed(name: string, collapsed: boolean): void {
		const rest = this.collapsed.filter((f) => f !== name);
		this.collapsed = collapsed ? [...rest, name] : rest;
		this.save();
	}

	private read(): { list: string[]; collapsed: string[] } {
		const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
		try {
			const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, unknown> | null;
			return { list: strings(raw?.list), collapsed: strings(raw?.collapsed) };
		} catch {
			return { list: [], collapsed: [] };
		}
	}

	private save(): void {
		try {
			localStorage.setItem(LOCAL_KEY, JSON.stringify({ list: this.list, collapsed: this.collapsed }));
		} catch {
			// 保存できない環境では無視
		}
	}
}

export const projectFolders = new ProjectFolders();
