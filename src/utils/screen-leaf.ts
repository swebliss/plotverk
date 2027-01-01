import { Keymap, type App, type ViewState, type WorkspaceLeaf } from 'obsidian';
import { leafHistoryState, pushLeafHistory } from './obsidian-internals';

/** Ctrl/Cmd-click: the writer asks for a new tab (Obsidian's own convention). */
export function wantsNewTab(evt: MouseEvent | KeyboardEvent): boolean {
	return Boolean(Keymap.isModEvent(evt));
}

/** One open tab, as far as choosing where a screen opens is concerned. */
export interface ScreenTab<L> {
	leaf: L;
	/** View type of what the tab shows. */
	type: string;
	pinned: boolean;
	/** Must stay as it is: it sits in a side panel, or an open sheet editor still saves back into it. */
	keep: boolean;
	/** When the writer last used it (0 = not since startup). */
	lastUsed: number;
}

/**
 * "Switch screens in the same tab": the tab whose screen may be replaced, or
 * null for a new tab. The current tab when it shows a Plotverk screen,
 * otherwise the Plotverk screen used last. Notes, pinned tabs and anything
 * else that isn't one of `screenTypes` are never chosen.
 */
export function chooseScreenTab<L>(tabs: ReadonlyArray<ScreenTab<L>>, current: L | null, screenTypes: ReadonlySet<string>): L | null {
	const free = tabs.filter((tab) => screenTypes.has(tab.type) && !tab.pinned && !tab.keep);
	const here = free.find((tab) => tab.leaf === current);
	if (here) return here.leaf;
	let best: ScreenTab<L> | null = null;
	for (const tab of free) if (!best || tab.lastUsed > best.lastUsed) best = tab;
	return best?.leaf ?? null;
}

export interface ScreenTabsOptions {
	app: App;
	/** The setting, read at the moment a screen opens. */
	sameTab: () => boolean;
	screenTypes: ReadonlySet<string>;
	/** Tabs that must stay as they are right now. */
	keep: () => ReadonlySet<WorkspaceLeaf>;
}

/**
 * Opens a Plotverk screen that isn't open yet: in a new tab, or, with "Switch
 * screens in the same tab" on, in place of another Plotverk screen. Callers
 * look for an already open tab first.
 */
export class ScreenTabs {
	private lastUsed = new WeakMap<WorkspaceLeaf, number>();
	private useCount = 0;
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private opts: ScreenTabsOptions) {}

	/** The writer went to this tab. */
	noteUse(leaf: WorkspaceLeaf): void {
		this.lastUsed.set(leaf, ++this.useCount);
	}

	/** `newTab`: the writer asked for a new tab (Ctrl/Cmd-click). */
	open(state: ViewState, newTab = false): Promise<WorkspaceLeaf> {
		if (newTab || !this.opts.sameTab()) return this.openNew(state);
		// One at a time: Obsidian silently ignores a second change to a tab that is still changing.
		const run = this.queue.then(() => this.replace(state));
		this.queue = run.catch(() => undefined);
		return run;
	}

	private async openNew(state: ViewState): Promise<WorkspaceLeaf> {
		const leaf = this.opts.app.workspace.getLeaf('tab');
		await leaf.setViewState(state);
		return leaf;
	}

	private async replace(state: ViewState): Promise<WorkspaceLeaf> {
		const { workspace } = this.opts.app;
		const leaf = chooseScreenTab(this.tabs(), workspace.getMostRecentLeaf(), this.opts.screenTypes);
		if (!leaf) return this.openNew(state);
		const before = leafHistoryState(leaf);
		const typeBefore = leaf.getViewState().type;
		await leaf.setViewState({ ...state, active: true });
		// Obsidian only fills the back arrow for views that notes may replace too, which
		// Plotverk's screens are not: this step is recorded here instead.
		const { type, state: shown } = leaf.getViewState();
		const otherFile = type === typeBefore && fileOf(shown) !== fileOf(before?.state?.state);
		if (before && (type !== typeBefore || otherFile)) pushLeafHistory(leaf, before);
		return leaf;
	}

	private tabs(): Array<ScreenTab<WorkspaceLeaf>> {
		const { workspace } = this.opts.app;
		const keep = this.opts.keep();
		const out: Array<ScreenTab<WorkspaceLeaf>> = [];
		workspace.iterateAllLeaves((leaf) => {
			// Saved state, not leaf.view: a tab Obsidian hasn't loaded since startup counts too.
			const { type, pinned } = leaf.getViewState();
			const root = leaf.getRoot();
			out.push({
				leaf,
				type,
				pinned: pinned === true,
				keep: keep.has(leaf) || root === workspace.leftSplit || root === workspace.rightSplit,
				lastUsed: this.lastUsed.get(leaf) ?? 0,
			});
		});
		return out;
	}
}

/** The grid or timeline a saved view state points at. */
function fileOf(state: Record<string, unknown> | undefined): unknown {
	return state?.filePath ?? state?.file;
}
