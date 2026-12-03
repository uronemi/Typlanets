const LOCAL_KEY = 'typlanets-project-folders';

const byName = (a: string, b: string) => a.localeCompare(b, 'ja');

/**
 * プロジェクト一覧を整理するフォルダ（1 階層）。
 * どのフォルダに入っているかは Project.projectFolder が持ち、ここでは空のフォルダも残すための一覧と
 * 折りたたみ状態をこのブラウザ（localStorage）に保存する。
 */
class ProjectFolders {
	list = $state<string[]>([]);
	collapsed = $state<string[]>([]);

	/** 保存済みの一覧に、プロジェクトが実際に入っているフォルダを足す */
	load(used: string[]): void {
		const saved = this.read();
		this.list = [...new Set([...saved.list, ...used])].sort(byName);
		this.collapsed = saved.collapsed.filter((f) => this.list.includes(f));
		this.save();
	}

	add(name: string): void {
		if (!this.list.includes(name)) this.list = [...this.list, name].sort(byName);
		this.save();
	}

	rename(from: string, to: string): void {
		this.list = this.list.map((f) => (f === from ? to : f)).sort(byName);
		this.collapsed = this.collapsed.map((f) => (f === from ? to : f));
		this.save();
	}

	remove(name: string): void {
		this.list = this.list.filter((f) => f !== name);
		this.collapsed = this.collapsed.filter((f) => f !== name);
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
