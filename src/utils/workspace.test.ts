import type { App, TFile } from 'obsidian';
import { openOrReveal } from './workspace';

interface FakeLeaf { view: { file?: { path: string } }; type: string; state: Record<string, unknown> }

function setup(leaves: FakeLeaf[]) {
	const all = leaves.map((l) => ({ view: l.view, getViewState: () => ({ type: l.type, state: l.state }) }));
	const revealLeaf = jest.fn();
	const openFile = jest.fn().mockResolvedValue(undefined);
	const getLeaf = jest.fn(() => ({ openFile }));
	const app = {
		workspace: { iterateAllLeaves: (cb: (leaf: unknown) => void) => all.forEach(cb), revealLeaf, getLeaf },
	} as unknown as App;
	return { app, all, revealLeaf, getLeaf, openFile };
}

const scene = { path: 'Book/Scenes/One.md' } as TFile;

describe('openOrReveal', () => {
	it('goes to the tab that already shows the note', async () => {
		const s = setup([{ view: { file: { path: scene.path } }, type: 'markdown', state: { file: scene.path } }]);
		await openOrReveal(s.app, scene);
		expect(s.revealLeaf).toHaveBeenCalledWith(s.all[0]);
		expect(s.getLeaf).not.toHaveBeenCalled();
	});

	it('finds a note tab Obsidian has not loaded since startup', async () => {
		const s = setup([{ view: {}, type: 'markdown', state: { file: scene.path } }]);
		await openOrReveal(s.app, scene);
		expect(s.revealLeaf).toHaveBeenCalledWith(s.all[0]);
		expect(s.getLeaf).not.toHaveBeenCalled();
	});

	it('is not fooled by a side panel that remembers the note', async () => {
		const s = setup([{ view: {}, type: 'backlink', state: { file: scene.path } }]);
		await openOrReveal(s.app, scene);
		expect(s.revealLeaf).not.toHaveBeenCalled();
		expect(s.openFile).toHaveBeenCalledWith(scene, undefined);
	});

	it('opens one new tab when the note is not open', async () => {
		const s = setup([]);
		await openOrReveal(s.app, scene);
		expect(s.getLeaf).toHaveBeenCalledWith('tab');
		expect(s.openFile).toHaveBeenCalledTimes(1);
	});
});
