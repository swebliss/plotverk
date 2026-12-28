import { GatherFacts, GatheredSheet, UndoFacts, planGather, planUngather } from './gather-plan';

const facts = (over: Partial<GatherFacts> = {}): GatherFacts => {
	const sheets = over.sheets ?? [];
	const notes = over.notes ?? sheets.map((s) => s.path);
	return {
		home: 'Saga', books: ['Saga/One', 'Far/Two'], sheets, notes,
		exists: (p) => notes.some((n) => n.toLowerCase() === p.toLowerCase()),
		isOpen: () => false, lockedBy: () => null, picturesTaken: () => null, linksToTwin: () => null, ...over,
	};
};
const s = (path: string, book = 'Saga/One') => ({ path, book, id: `id-${path}` });
const reasons = (f: GatherFacts) => planGather(f).stays.map((x) => [x.path, x.reason]);

describe('what a gather would move', () => {
	test('from a nested and an outside book, sub-folders kept', () => {
		const plan = planGather(facts({ sheets: [
			s('Saga/One/Codex/Characters/Gary.md'), s('Far/Two/Codex/Places/North/Mill.md', 'Far/Two'),
		] }));
		expect(plan.stays).toEqual([]);
		expect(plan.moves.map((m) => [m.path, m.to])).toEqual([
			['Far/Two/Codex/Places/North/Mill.md', 'Saga/Codex/Places/North/Mill.md'],
			['Saga/One/Codex/Characters/Gary.md', 'Saga/Codex/Characters/Gary.md'],
		]);
	});

	test('Book 1 living in the series folder: its sheets are there already', () => {
		const f = facts({ books: ['Saga', 'Saga/Two'], sheets: [s('Saga/Codex/Characters/Gary.md', 'Saga'), s('Saga/Two/Codex/Characters/Tom.md', 'Saga/Two')] });
		expect(planGather(f)).toMatchObject({ moves: [{ to: 'Saga/Codex/Characters/Tom.md' }], stays: [] });
	});

	test('a book at the top of the vault', () => {
		const f = facts({ books: ['', 'Saga/Two'], sheets: [s('Codex/Characters/Tom.md', '')] });
		expect(planGather(f).moves[0].to).toBe('Saga/Codex/Characters/Tom.md');
	});

	test('same names always stay, whatever the capitals', () => {
		expect(reasons(facts({
			sheets: [s('Saga/One/Codex/Characters/Gary.md'), s('Saga/One/Codex/Characters/Ann.md'), s('Far/Two/Codex/Characters/ann.md', 'Far/Two'), s('Saga/One/Codex/Characters/Zed.md')],
			notes: ['Saga/One/Codex/Characters/Gary.md', 'Saga/Codex/Places/GARY.md', 'Saga/One/Codex/Characters/Ann.md', 'Far/Two/Codex/Characters/ann.md', 'Saga/One/Codex/Characters/Zed.md', 'Solo/Codex/Characters/Zed.md'],
		}))).toEqual([
			['Far/Two/Codex/Characters/ann.md', 'twoBooks'],
			['Saga/One/Codex/Characters/Ann.md', 'twoBooks'],
			['Saga/One/Codex/Characters/Gary.md', 'inSeries'],
			['Saga/One/Codex/Characters/Zed.md', 'sameName'],
		]);
	});

	test('a sheet that links to a name two files have stays', () => {
		const f = facts({ sheets: [s('Saga/One/Codex/Characters/Tom.md')], linksToTwin: () => 'Sarah' });
		expect(planGather(f).stays).toEqual([{ name: 'Tom', path: 'Saga/One/Codex/Characters/Tom.md', reason: 'links', other: 'Sarah' }]);
	});

	test('open, own folder, a grid that can’t be updated, a picture folder in the way: each stays with its reason', () => {
		const p = (n: string) => `Saga/One/Codex/Characters/${n}.md`;
		expect(reasons(facts({
			sheets: [s(p('Open')), s('Saga/One/My people/Own.md'), s(p('Locked')), s(p('Pics'))],
			isOpen: (x) => x === p('Open'),
			lockedBy: (x) => (x === p('Locked') ? 'Saga/One/One.storygrid' : null),
			picturesTaken: (x) => (x.path === p('Pics') ? 'Saga/Images/Characters/Pics' : null),
		}))).toEqual([[p('Locked'), 'locked'], [p('Open'), 'open'], [p('Pics'), 'pictures'], ['Saga/One/My people/Own.md', 'ownFolder']]);
	});
});

describe('what an Undo would move back', () => {
	const item = (name: string, id: string | null = `id-${name}`): GatheredSheet => ({
		id, name, book: 'Saga/One', from: `Saga/One/Codex/Characters/${name}.md`, to: `Saga/Codex/Characters/${name}.md`,
	});
	const undo = (notes: Record<string, string | null>, over: Partial<UndoFacts> = {}): UndoFacts => ({
		notes: Object.keys(notes), idAt: (p) => notes[p] ?? null,
		exists: (p) => p === 'Saga/One' || p in notes, isOpen: () => false, lockedBy: () => null, linksToTwin: () => null, ...over,
	});

	test('never on a guess: no id yet, id taken off, or no id kept', () => {
		const at = 'Saga/Codex/Characters/A.md';
		expect(planUngather([item('A')], undo({ [at]: null })).stays[0].reason).toBe('unsure');
		expect(planUngather([item('A', null)], undo({ [at]: 'stranger' })).stays[0].reason).toBe('gone');
		expect(planUngather([item('A')], undo({ [at]: 'id-A' }, { linksToTwin: () => 'Sarah' })).stays[0]).toMatchObject({ reason: 'links', other: 'Sarah' });
	});

	test('still in place, or renamed since: back to its book, the new name kept', () => {
		const plan = planUngather([item('Gary'), item('Tom')], undo({ 'Saga/Codex/Characters/Gary.md': 'id-Gary', 'Saga/Codex/Characters/Thomas.md': 'id-Tom' }));
		expect(plan.moves.map((m) => [m.at, m.to])).toEqual([
			['Saga/Codex/Characters/Gary.md', 'Saga/One/Codex/Characters/Gary.md'],
			['Saga/Codex/Characters/Thomas.md', 'Saga/One/Codex/Characters/Thomas.md'],
		]);
	});

	test('a gather that was cut short: what never left counts as back', () => {
		const plan = planUngather([item('Gary'), item('Tom')], undo({ 'Saga/Codex/Characters/Gary.md': 'id-Gary', 'Saga/One/Codex/Characters/Tom.md': 'id-Tom' }));
		expect(plan.moves).toHaveLength(1);
		expect(plan.back.map((b) => b.name)).toEqual(['Tom']);
	});

	test('moved elsewhere, deleted, a different sheet in its place, a taken spot or name: never touched', () => {
		const plan = planUngather(['A', 'B', 'C', 'D', 'E'].map((n) => item(n)), undo({
			'Saga/Codex/Villains/A.md': 'id-A',
			'Saga/Codex/Characters/C.md': 'someone-else',
			'Saga/Codex/Characters/D.md': 'id-D', 'Saga/One/Codex/Characters/D.md': 'new-d',
			'Saga/Codex/Characters/E.md': 'id-E', 'Solo/E.md': null,
		}));
		expect(plan.moves).toEqual([]);
		expect(plan.stays.map((x) => [x.item.name, x.reason])).toEqual([['A', 'moved'], ['B', 'gone'], ['C', 'gone'], ['D', 'taken'], ['E', 'sameName']]);
	});

	test('its book’s folder is gone', () => {
		const plan = planUngather([item('A')], undo({ 'Saga/Codex/Characters/A.md': 'id-A' }, { exists: () => false }));
		expect(plan.stays[0].reason).toBe('noBook');
	});
});
