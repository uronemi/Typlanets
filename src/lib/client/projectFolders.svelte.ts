import { reparent } from '../paths';
import { liftOut, normalizeFolderPath, sortFolders, withAncestors } from './folderPaths';

const LOCAL_KEY = 'typlanets-project-folders';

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
	}

	/** 名前・場所の変更（サブフォルダも一緒に移る） */
	rename(from: string, to: string): void {
		this.list = sortFolders(this.list.map((f) => reparent(f, from, to)));
		this.collapsed = this.collapsed.map((f) => reparent(f, from, to));
		this.save();
	}

	/** 削除（サブフォルダは 1 つ上に移る） */
	remove(path: string): void {
		this.list = sortFolders(this.list.map((f) => liftOut(f, path)));
		this.collapsed = this.collapsed.filter((f) => f !== path).map((f) => liftOut(f, path));
		this.save();
	}

	/** 祖先も含めて開いた状態にする */
	expand(path: string): void {
		const open = withAncestors(path);
		this.collapsed = this.collapsed.filter((f) => !open.includes(f));
		this.save();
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
