import type { App, ViewState, WorkspaceLeaf } from 'obsidian';
import { chooseScreenTab, ScreenTabs, type ScreenTab } from './screen-leaf';

const TYPES = new Set(['overview', 'grid', 'codex']);
const tab = (leaf: string, type: string, more: Partial<ScreenTab<string>> = {}): ScreenTab<string> =>
	({ leaf, type, pinned: false, keep: false, lastUsed: 0, ...more });

describe('chooseScreenTab', () => {
	it('takes the current tab when it shows a screen, even if another was used later', () => {
		expect(chooseScreenTab([tab('a', 'grid', { lastUsed: 9 }), tab('b', 'codex')], 'b', TYPES)).toBe('b');
	});
	it('takes the last used screen when the writer is in a note', () => {
		const tabs = [tab('a', 'grid', { lastUsed: 1 }), tab('b', 'codex', { lastUsed: 5 }), tab('n', 'markdown', { lastUsed: 9 })];
		expect(chooseScreenTab(tabs, 'n', TYPES)).toBe('b');
	});
	it('takes the first screen when none was used since startup', () => {
		expect(chooseScreenTab([tab('n', 'markdown'), tab('a', 'grid'), tab('b', 'codex')], 'n', TYPES)).toBe('a');
	});
	it('never takes notes, the sheet editor or the Writing Desk', () => {
		const tabs = [tab('n', 'markdown'), tab('s', 'storygrid-sheet-editor'), tab('w', 'storygrid-outline-view')];
		expect(chooseScreenTab(tabs, 'n', TYPES)).toBeNull();
		expect(chooseScreenTab(tabs, 's', TYPES)).toBeNull();
	});
	it('skips a pinned current tab and uses another screen', () => {
		expect(chooseScreenTab([tab('a', 'grid', { pinned: true }), tab('b', 'codex')], 'a', TYPES)).toBe('b');
	});
	it('a new tab when every screen is pinned or must stay', () => {
		expect(chooseScreenTab([tab('a', 'grid', { pinned: true }), tab('b', 'codex', { keep: true })], 'b', TYPES)).toBeNull();
	});
	it('a new tab when nothing is open', () => {
		expect(chooseScreenTab([], null, TYPES)).toBeNull();
	});
});

class FakeLeaf {
	pushed: unknown[] = [];
	history = { pushState: (s: unknown) => { this.pushed.push(s); } };
	working = false;
	constructor(public vs: ViewState, public root = 'main') {}
	getViewState(): ViewState { return this.vs; }
	getHistoryState() { return { state: this.vs }; }
	getRoot() { return this.root; }
	async setViewState(vs: ViewState): Promise<void> {
		if (this.working) return; // as Obsidian does
		this.working = true;
		await Promise.resolve();
		this.vs = vs;
		this.working = false;
	}
}

function setup(leaves: FakeLeaf[], current: FakeLeaf | null, on = true, keep: FakeLeaf[] = []) {
	const all = [...leaves];
	const getLeaf = jest.fn(() => { const l = new FakeLeaf({ type: 'empty' }); all.push(l); return l; });
	const app = {
		workspace: {
			getLeaf, leftSplit: 'left', rightSplit: 'right',
			getMostRecentLeaf: () => current,
			iterateAllLeaves: (cb: (l: FakeLeaf) => void) => all.forEach(cb),
		},
	} as unknown as App;
	const tabs = new ScreenTabs({
		app, sameTab: () => on, screenTypes: TYPES, keep: () => new Set(keep as unknown as WorkspaceLeaf[]),
	});
	return { all, getLeaf, tabs };
}

describe('ScreenTabs', () => {
	it('off: always a new tab, given exactly the state asked for', async () => {
		const grid = new FakeLeaf({ type: 'grid' });
		const s = setup([grid], grid, false);
		const leaf = await s.tabs.open({ type: 'codex' });
		expect(leaf.getViewState()).toEqual({ type: 'codex' });
		expect(grid.vs.type).toBe('grid');
		expect(s.getLeaf).toHaveBeenCalledWith('tab');
	});
	it('on: replaces the screen and lets the back arrow return to it', async () => {
		const grid = new FakeLeaf({ type: 'grid', state: { filePath: 'a.storygrid' } });
		const s = setup([grid], grid);
		await s.tabs.open({ type: 'codex' });
		expect(grid.vs).toEqual({ type: 'codex', active: true });
		expect(grid.pushed).toEqual([{ state: { type: 'grid', state: { filePath: 'a.storygrid' } } }]);
		expect(s.getLeaf).not.toHaveBeenCalled();
	});
	it('on: another grid in the grid tab is a step back too', async () => {
		const grid = new FakeLeaf({ type: 'grid', state: { filePath: 'a.storygrid' } });
		await setup([grid], grid).tabs.open({ type: 'grid', state: { filePath: 'b.storygrid' } });
		expect(grid.pushed).toHaveLength(1);
	});
	it('on, but a new tab asked for (Ctrl/Cmd-click)', async () => {
		const grid = new FakeLeaf({ type: 'grid' });
		const s = setup([grid], grid);
		await s.tabs.open({ type: 'codex' }, true);
		expect(grid.vs.type).toBe('grid');
		expect(s.getLeaf).toHaveBeenCalledTimes(1);
	});
	it('on: leaves side panels and tabs a sheet editor saves into alone', async () => {
		const side = new FakeLeaf({ type: 'codex' }, 'right');
		const waiting = new FakeLeaf({ type: 'grid' });
		const s = setup([side, waiting], waiting, true, [waiting]);
		await s.tabs.open({ type: 'overview' });
		expect([side.vs.type, waiting.vs.type]).toEqual(['codex', 'grid']);
		expect(s.getLeaf).toHaveBeenCalledTimes(1);
	});
	it('on: two quick clicks both count, and make no extra tab', async () => {
		const grid = new FakeLeaf({ type: 'grid' });
		const s = setup([grid], grid);
		await Promise.all([s.tabs.open({ type: 'codex' }), s.tabs.open({ type: 'overview' })]);
		expect(grid.vs.type).toBe('overview');
		expect(s.getLeaf).not.toHaveBeenCalled();
	});
	it('on: remembers which screen was used last', async () => {
		const a = new FakeLeaf({ type: 'grid' });
		const b = new FakeLeaf({ type: 'codex' });
		const note = new FakeLeaf({ type: 'markdown' });
		const s = setup([a, b, note], note);
		s.tabs.noteUse(b as unknown as WorkspaceLeaf);
		s.tabs.noteUse(a as unknown as WorkspaceLeaf);
		s.tabs.noteUse(b as unknown as WorkspaceLeaf);
		await s.tabs.open({ type: 'overview' });
		expect([a.vs.type, b.vs.type]).toEqual(['grid', 'overview']);
	});
});
