import { TFile } from 'obsidian';
import { shownNotices } from './__mocks__/obsidian';
import { EntityIndex } from './entities/entity-index-store';
import { SeriesSettings, configureSeriesScope } from './entities/series-scope';
import { configureSheetImages, followSheetRename } from './entities/sheet-images';
import { GatherHost, GatherService } from './gather-service';
import type { GridData, StorygridSettings } from './grid-data';
import { seriesVault, sheet } from './test/series-vault';
import { TimelineData, remapTimelinePath } from './timeline/timeline-data';
import { renameGridCardPaths } from './utils/card-paths';
import { applyPathMove } from './utils/project-move';

const GARY = 'Saga/Book One/Codex/Characters/Gary Wendish.md';
const GARY_NEW = 'Saga/Codex/Characters/Gary Wendish.md';
const PIC = 'Saga/Book One/Images/Characters/Gary Wendish/gary.png';
const grid = (cards: unknown[], version = 1) => JSON.stringify({ version, id: 'g1', name: 'Book One', rows: [], columns: [], cards }, null, 2);

/** The reporter's layout: Sarah in the series Codex, Gary in the book, cards, a Timeline, relationships, a picture, a setup. */
const LAYOUT: Record<string, string> = {
	'Saga/Codex/Characters/Sarah Wendish.md': sheet('character', 'Sarah Wendish', { body: '## Relationships\n\nChild: [[Gary Wendish]]\n' }),
	'Saga/Book One/Book One.storygrid': grid([{ id: 'c1', linkedDocPath: 'Saga/Book One/Scenes/One.md', characterPaths: [GARY, 'Saga/Codex/Characters/Sarah Wendish.md'], linkedEntityPaths: { location: ['Saga/Book One/Codex/Places/Mill.md'] } }]),
	'Saga/Book One/Story.timeline': JSON.stringify({ version: 1, plotlines: [], calendar: {}, sceneDates: {}, eventDisplay: { 'Saga/Book One/Codex/Events/Storm.md': {} }, links: [{ scenePath: 'Saga/Book One/Scenes/One.md', targetNotePath: GARY }] }, null, 2),
	[GARY]: sheet('character', 'Gary Wendish', { body: `![[${PIC}]]\n\n## Relationships\n\nParent: [[Sarah Wendish]]\n` }),
	[PIC]: '<png>',
	'Saga/Book One/Codex/Places/Mill.md': sheet('location', 'Mill'),
	'Saga/Book One/Codex/Setups/The key.md': sheet('setup', 'The key', { body: 'About [[Gary Wendish]]\n' }),
	'Saga/Book One/Codex/Events/Storm.md': sheet('event', 'Storm', { body: 'Participants: [[Gary Wendish]]\n' }),
	'Saga/Book One/Scenes/One.md': sheet('scene', 'One', { body: `[[Gary Wendish|Gary]] at the [[Mill]]. See [[${GARY.slice(0, -3)}|his page]].\n` }),
	'Far/Book Two/Book Two.storygrid': grid([]),
	'Far/Book Two/Codex/Characters/Tom.md': sheet('character', 'Tom'),
	'Far/Book Two/Codex/Characters/Ann.md': sheet('character', 'Ann', { id: 'ent_ann2' }),
	'Saga/Codex/Characters/Ann.md': sheet('character', 'Ann'),
	'Solo/Solo.storygrid': grid([]),
	'Solo/Codex/Characters/Zed.md': sheet('character', 'Zed'),
};

function world(layout: Record<string, string> = LAYOUT) {
	const v = seriesVault(layout);
	const settings = {
		isSeriesMode: true,
		seriesRegistry: { s: { name: 'Saga', rootPath: 'Saga' } },
		bookRegistry: {
			b1: { name: 'Book One', seriesId: 's', gridPath: 'Saga/Book One/Book One.storygrid' },
			b2: { name: 'Book Two', seriesId: 's', gridPath: 'Far/Book Two/Book Two.storygrid' },
		},
	} as unknown as StorygridSettings;
	configureSeriesScope(() => settings as SeriesSettings);
	const index = new EntityIndex(v.app);
	index.rebuild();
	configureSheetImages({ location: () => 'per-sheet', folderName: () => 'Images', rootFor: (p) => index.rootFor(p) });
	// What the plugin does on every rename: settings, grids, timelines, then pictures.
	const waiting: Array<() => Promise<void>> = [];
	const saves: string[] = [];
	v.onRename.push((file, oldPath) => {
		const isFolder = !(file instanceof TFile);
		applyPathMove(settings, { oldPath, newPath: file.path, isFolder });
		for (const [p, text] of v.vault.files) {
			if (p.includes('/pvbackup/')) continue;
			if (p.endsWith('.storygrid')) v.vault.files.set(p, JSON.stringify(renameGridCardPaths(JSON.parse(text) as GridData, oldPath, file.path), null, 2));
			if (p.endsWith('.timeline')) v.vault.files.set(p, JSON.stringify(remapTimelinePath(JSON.parse(text) as TimelineData, oldPath, file.path), null, 2));
		}
		if (file instanceof TFile && file.extension === 'md') waiting.push(() => followSheetRename(v.app, file, oldPath));
	});
	const open = new Set<string>();
	const host: GatherHost = {
		app: v.app, settings,
		saveSettingsQuiet: async () => { saves.push(JSON.stringify(settings.dashboard?.gathers ?? {})); },
		renamesSettled: async () => { while (waiting.length) await waiting.shift()!(); },
		isSheetOpen: (p) => open.has(p),
	};
	const service = new GatherService(host);
	/** Every link in every note, with the sheet's own identity instead of its path, plus every path a grid or timeline stores. */
	const links = () => {
		const id = (p: string) => /storygrid-id: (\S+)/.exec(v.text(p))?.[1] ?? p.split('/').pop();
		const out: string[] = [];
		for (const [p, text] of v.vault.files) {
			if (p.includes('/pvbackup/')) continue;
			if (p.endsWith('.md')) for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
				const dest = v.app.metadataCache.getFirstLinkpathDest(m[1].split('|')[0], p);
				out.push(`${id(p)} -> ${dest ? id(dest.path) : `BROKEN ${m[1]}`}`);
			}
			if (/\.(storygrid|timeline)$/.test(p)) for (const m of text.matchAll(/"([^"]+\.md)"/g)) out.push(`${p} -> ${v.vault.files.has(m[1]) ? id(m[1]) : `BROKEN ${m[1]}`}`);
		}
		return out.sort();
	};
	const sheets = () => [...v.vault.files.keys()].filter((p) => !p.includes('/pvbackup/')).sort();
	const run = async (root = 'Saga') => {
		const p = (await service.preview(root))!;
		return service.gather(root, p.moves);
	};
	return { ...v, settings, service, links, sheets, open, saves, run, record: () => settings.dashboard?.gathers?.Saga?.[0] };
}

beforeEach(() => { shownNotices.length = 0; (globalThis as { window?: unknown }).window ??= globalThis; });
afterAll(() => configureSeriesScope(() => ({})));

test('the preview says what moves and what stays, and changes nothing', async () => {
	const w = world();
	const before = JSON.stringify([...w.vault.files]);
	const p = (await w.service.preview('Saga/Book One'))!;
	expect(p.moves.map((m) => m.name).sort()).toEqual(['Gary Wendish', 'Mill', 'The key', 'Tom']);
	expect(p.stays).toEqual([{ name: 'Ann', path: 'Far/Book Two/Codex/Characters/Ann.md', reason: 'inSeries', other: 'Saga/Codex/Characters/Ann.md' }]);
	expect(p.blocks).toEqual([]);
	expect(JSON.stringify([...w.vault.files])).toBe(before);
	expect(w.service.split('Saga').movable).toBe(4);
	expect(await w.service.preview('Solo')).toBeNull();
	expect(w.service.split('Solo').movable).toBe(0);
});

test('gather, then Undo: every link, card, Timeline path and picture leads to the same sheet all the way', async () => {
	const w = world();
	const [links, files] = [w.links(), w.sheets()];
	expect(links.join()).not.toContain('BROKEN');
	expect(await w.run()).toEqual({ moved: 4, stopped: null, behind: [], skipped: [], id: w.record()?.id, folder: 'Saga/Codex', backup: w.record()?.backup });
	expect(w.links()).toEqual(links);
	expect(w.vault.files.has(GARY_NEW)).toBe(true);
	expect(w.vault.files.has('Saga/Images/Characters/Gary Wendish/gary.png')).toBe(true);
	expect(w.text('Saga/Codex/Characters/Sarah Wendish.md')).toContain('Child: [[Gary Wendish]]');
	// Events, scenes and the same-name sheet stayed.
	for (const p of ['Saga/Book One/Codex/Events/Storm.md', 'Far/Book Two/Codex/Characters/Ann.md']) expect(w.vault.files.has(p)).toBe(true);
	expect(w.service.split('Saga').movable).toBe(0);
	// The history shows it for the series and each book.
	for (const root of ['Saga', 'Saga/Book One', 'Far/Book Two']) expect(w.service.recordsFor(root)).toHaveLength(1);
	expect(w.service.recordsFor('Solo')).toHaveLength(0);

	await w.service.undo(w.record()!.id);
	expect(w.links()).toEqual(links);
	expect(w.sheets()).toEqual(files);
	expect(w.record()).toMatchObject({ state: 'undone', items: [], count: 4 });
});

test('safety copies of every sheet and grid that changes are made first; without them nothing moves', async () => {
	const w = world();
	const before = w.text('Saga/Book One/Book One.storygrid');
	await w.run();
	const copies = [...w.vault.files].filter(([p]) => p.includes('/pvbackup/Gather backups/'));
	expect(copies.map(([p]) => p.split('/').pop()).join()).toContain('Old and new places.txt');
	expect(copies.some(([, text]) => text === before)).toBe(true);
	expect(copies.every(([p]) => /\.(txt|json)$/.test(p))).toBe(true);
	expect(copies.find(([p]) => p.endsWith('places.txt'))![1]).toContain(`${GARY}\n  -> ${GARY_NEW}`);

	const w2 = world();
	const files = w2.sheets();
	const create = w2.vault.create.bind(w2.vault);
	w2.vault.create = async (p: string, c: string) => { if (p.includes('Gather backups')) throw new Error('disk full'); return create(p, c); };
	expect(await w2.run()).toMatchObject({ moved: 0, stopped: expect.any(String) as string });
	expect(w2.sheets()).toEqual(files);
	expect(w2.record()).toBeUndefined();
});

test('one move fails: it stops there, what moved is recorded, and Undo brings it back', async () => {
	const w = world();
	const [links, files] = [w.links(), w.sheets()];
	w.failRename.when = (to) => to.endsWith('/Codex/Places/Mill.md');
	const result = (await w.run())!;
	expect(result.stopped).toContain('in use');
	expect(w.record()!.items).toHaveLength(result.moved);
	expect(result.moved).toBeGreaterThan(0);
	expect(w.links()).toEqual(links);
	w.failRename.when = null;
	await w.service.undo(w.record()!.id);
	expect(w.sheets()).toEqual(files);
});

test('every old and new place is saved before the first file moves', async () => {
	const w = world();
	w.failRename.when = () => { expect(w.saves[0]).toContain(GARY); return false; };
	await w.run();
	expect(JSON.parse(w.saves[0])).toMatchObject({ Saga: [{ count: 4, state: 'applied' }] });
});

test('Undo after the writer renamed one sheet, moved another and deleted a third', async () => {
	const w = world();
	await w.run();
	await w.app.fileManager.renameFile(w.file(GARY_NEW), 'Saga/Codex/Characters/Garold.md');
	w.vault.folders.add('Saga/Villains');
	await w.app.fileManager.renameFile(w.file('Saga/Codex/Characters/Tom.md'), 'Saga/Villains/Tom.md');
	await w.vault.trash(w.file('Saga/Codex/Places/Mill.md'), true);
	await w.service.undo(w.record()!.id);
	expect(w.vault.files.has('Saga/Book One/Codex/Characters/Garold.md')).toBe(true);
	expect(w.vault.files.has('Saga/Villains/Tom.md')).toBe(true);
	expect(w.vault.files.has('Saga/Book One/Codex/Setups/The key.md')).toBe(true);
	expect(shownNotices.join()).toContain('Saga/Villains/Tom.md');
	// The deleted one may come back from the trash: it keeps its Undo.
	expect(w.record()).toMatchObject({ state: 'applied', items: [{ name: 'Mill' }] });
});

test('a moving sheet whose own link could open the other Sarah stays', async () => {
	const tom = 'Far/Book Two/Codex/Characters/Tom.md';
	const w = world({ ...LAYOUT, 'Far/Book Two/Codex/Characters/Sarah Wendish.md': sheet('character', 'Sarah Wendish', { id: 'ent_sarah2' }), [tom]: sheet('character', 'Tom', { body: '## Relationships\n\nParent: [[Sarah Wendish]]\n' }) });
	const links = w.links();
	const p = (await w.service.preview('Saga'))!;
	// Gary links to a Sarah too.
	expect(p.stays.filter((x) => x.reason === 'links').map((x) => [x.name, x.other])).toEqual([['Tom', 'Sarah Wendish'], ['Gary Wendish', 'Sarah Wendish']]);
	await w.run();
	expect(w.links()).toEqual(links);
});

test('a sheet with a link that starts from its own folder needs Obsidian’s link updating', async () => {
	const w = world({ ...LAYOUT, 'Far/Book Two/Codex/Characters/Tom.md': sheet('character', 'Tom', { body: '[[../Places/Inn]]\n' }), 'Saga/Book One/Scenes/One.md': '[[Gary Wendish]]', [GARY]: sheet('character', 'Gary Wendish'), 'Saga/Book One/Story.timeline': '{}' });
	w.config.alwaysUpdateLinks = false;
	expect((await w.service.preview('Saga'))!.blocks).toEqual(['linkUpdates']);
});

test('Undo while Obsidian is still reading the notes waits, and is never used up for nothing', async () => {
	const w = world();
	const files = w.sheets();
	await w.run();
	const cache = w.app.metadataCache as unknown as { getFileCache: unknown };
	const real = cache.getFileCache;
	// A note that lost its id: Plotverk can't be sure, says so, and keeps the Undo.
	const mill = 'Saga/Codex/Places/Mill.md';
	const text = w.text(mill);
	w.vault.files.set(mill, text.replace(/storygrid-id: .*\n/, ''));
	cache.getFileCache = () => null;
	const before = w.sheets();
	await w.service.undo(w.record()!.id);
	expect(w.sheets()).toEqual(before);
	expect(w.record()!.items).toHaveLength(4);
	expect((await w.service.preview('Saga'))!.moves).toEqual([]);
	cache.getFileCache = real;
	await w.service.undo(w.record()!.id);
	expect(w.record()).toMatchObject({ state: 'applied', items: [{ name: 'Mill' }] });
	expect(shownNotices.join()).toContain('Mill');
	w.vault.files.set(mill, text);
	await w.service.undo(w.record()!.id);
	expect(w.sheets()).toEqual(files);
});

test('folders that differ only in capitals end up as one, and Undo still works', async () => {
	const w = world({ ...LAYOUT, 'Saga/Book One/Codex/Characters/Villains/Ax.md': sheet('character', 'Ax'), 'Far/Book Two/Codex/Characters/villains/Bo.md': sheet('character', 'Bo') });
	const files = w.sheets();
	expect(await w.run()).toMatchObject({ moved: 6, stopped: null });
	expect(w.sheets().filter((p) => /villains\//i.test(p)).map((p) => p.split('/').slice(0, -1).join('/'))).toEqual(expect.arrayContaining([expect.stringMatching(/^Saga\/Codex\/Characters\/villains$/i)]) as string[]);
	expect(new Set(w.sheets().filter((p) => /villains\//i.test(p)).map((p) => p.split('/')[3])).size).toBe(1);
	await w.service.undo(w.record()!.id);
	expect(w.sheets()).toEqual(files);
});

test('a book keeps its Undo when Series mode is switched off', async () => {
	const w = world();
	const files = w.sheets();
	await w.run();
	(w.settings as { isSeriesMode: boolean }).isSeriesMode = false;
	const [record] = w.service.recordsFor('Saga/Book One');
	expect(record).toBeDefined();
	expect(w.service.recordsFor('Solo')).toEqual([]);
	await w.service.undo(record.id);
	expect(w.sheets()).toEqual(files);
});

test('a sheet without an id gets one, so a new sheet in its place is never taken for it', async () => {
	const tom = 'Far/Book Two/Codex/Characters/Tom.md';
	const w = world({ ...LAYOUT, [tom]: '---\nstorygrid-type: character\n---\n# Tom\n' });
	await w.run();
	const at = 'Saga/Codex/Characters/Tom.md';
	expect(w.record()!.items.find((i) => i.name === 'Tom')!.id).toBeTruthy();
	w.vault.files.set(at, '---\nstorygrid-type: character\nstorygrid-id: another\n---\n# Tom\n');
	await w.service.undo(w.record()!.id);
	expect(w.vault.files.has(at)).toBe(true);
	expect(w.vault.files.has(tom)).toBe(false);
});

test('a sheet with damaged properties stays, named, and the others move', async () => {
	const w = world({ ...LAYOUT, 'Saga/Book One/Codex/Characters/Bad.md': '# Bad\n' });
	const real = w.app.fileManager.processFrontMatter.bind(w.app.fileManager);
	w.app.fileManager.processFrontMatter = async (f, fn) => { if (f.basename === 'Bad') throw new Error('YAML'); return real(f, fn); };
	expect(await w.run()).toMatchObject({ moved: 4, stopped: null, skipped: ['Bad'] });
	expect(w.vault.files.has('Saga/Book One/Codex/Characters/Bad.md')).toBe(true);
});

test('a folder at the top of the vault with the same name hides no twin', async () => {
	const tom = 'Far/Book Two/Codex/Characters/Tom.md';
	const w = world({ ...LAYOUT, [tom]: sheet('character', 'Tom', { body: 'Parent: [[Ann]]\n' }), 'Ann/Ann.storygrid': grid([]) });
	expect((await w.service.preview('Saga'))!.stays).toContainEqual({ name: 'Tom', path: tom, reason: 'links', other: 'Ann' });
});

test('the explanation names the writer’s own numbers, and is gone when nothing is split', async () => {
	const w = world();
	expect(w.service.split('Saga')).toEqual({ total: 5, movable: 4, books: [{ name: 'Book One', count: 3 }, { name: 'Book Two', count: 2 }] });
	expect(w.service.explanation('Saga/Book One')[0]).toBe('Plotverk found 5 sheets in your book folders: 3 in Book One, 2 in Book Two.');
	expect(w.service.split('Solo').total).toBe(0);
	const gone = world({ 'Saga/Book One/Book One.storygrid': grid([]), 'Saga/Codex/Characters/A.md': sheet('character', 'A'), 'Saga/Book One/Codex/Events/E.md': sheet('event', 'E') });
	expect(gone.service.split('Saga').total).toBe(0);
	const one = world({ 'Saga/Book One/Book One.storygrid': grid([]), 'Saga/Book One/Codex/Characters/A.md': sheet('character', 'A') });
	expect(one.service.explanation('Saga')[0]).toBe('Plotverk found 1 sheet in the folder of Book One.');
});

test('Settings offers the newest gather that still has a sheet to bring back', async () => {
	const w = world();
	const p = (await w.service.preview('Saga'))!;
	const only = (name: string) => p.moves.filter((m) => m.name === name);
	const first = (await w.service.gather('Saga', only('Mill')))!.id;
	const second = (await w.service.gather('Saga', only('Tom')))!.id;
	expect(w.service.lastToUndo('Saga')!.id).toBe(second);
	await w.vault.trash(w.file('Saga/Codex/Characters/Tom.md'), true);
	expect(w.service.lastToUndo('Saga')!.id).toBe(first);
	await w.service.undo(first!);
	expect(w.service.lastToUndo('Saga')).toBeNull();
});

test('the number in the Codex follows the notes', async () => {
	const w = world();
	expect(w.service.split('Saga').movable).toBe(4);
	w.vault.seed('Saga/Book One/Codex/Characters/New.md', sheet('character', 'New'));
	expect(w.service.split('Saga').movable).toBe(4);
	w.service.forgetOffers();
	expect(w.service.split('Saga').movable).toBe(5);
});

test('a sheet that stays because of its links is not counted in the Codex as one that can move', async () => {
	const tom = 'Far/Book Two/Codex/Characters/Tom.md';
	const w = world({ ...LAYOUT, [tom]: sheet('character', 'Tom', { body: 'Parent: [[Ann]]\n' }) });
	const { moves, stays } = (await w.service.preview('Saga'))!;
	expect(stays).toContainEqual({ name: 'Tom', path: tom, reason: 'links', other: 'Ann' });
	expect(w.service.split('Saga').movable).toBe(moves.length);
	await w.run();
	// Only sheets that can't move are left: the line in the Codex has nothing to offer.
	expect(w.service.split('Saga').movable).toBe(0);
});

test('Undo with one sheet open: that one stays, and Undo is still there for it', async () => {
	const w = world();
	const files = w.sheets();
	await w.run();
	w.open.add(GARY_NEW);
	await w.service.undo(w.record()!.id);
	expect(w.record()).toMatchObject({ state: 'applied', items: [{ name: 'Gary Wendish' }] });
	w.open.clear();
	await w.service.undo(w.record()!.id);
	expect(w.sheets()).toEqual(files);
});

test('the series folder renamed after a gather: Undo still finds everything', async () => {
	const w = world();
	await w.run();
	applyPathMove(w.settings, { oldPath: 'Saga', newPath: 'Tales', isFolder: true });
	expect(w.settings.dashboard!.gathers!.Tales[0].items.find((i) => i.name === 'Gary Wendish')).toMatchObject({
		from: GARY.replace('Saga', 'Tales'), to: GARY_NEW.replace('Saga', 'Tales'), book: 'Tales/Book One',
	});
});

test('sheets a newer Plotverk’s grid links, or a card names with a typed folder link, stay', async () => {
	const w = world({
		...LAYOUT,
		'Saga/Book One/Book One.storygrid': grid([{ id: 'c1', characterPaths: [GARY] }], 99),
		'Far/Book Two/Book Two.storygrid': grid([{ id: 'c2', description: 'see [[Far/Book Two/Codex/Characters/Tom|him]]' }]),
	});
	const p = (await w.service.preview('Saga'))!;
	expect(p.stays.filter((s) => s.reason === 'locked').map((s) => [s.name, s.other])).toEqual([
		['Tom', 'Far/Book Two/Book Two.storygrid'], ['Gary Wendish', 'Saga/Book One/Book One.storygrid'],
	]);
});

test('Obsidian settings that would break links stop it, before anything moves', async () => {
	const w = world();
	const files = w.sheets();
	w.config.alwaysUpdateLinks = false;
	expect((await w.service.preview('Saga'))!.blocks).toEqual(['linkUpdates']);
	expect(await w.run()).toBeNull();
	w.config.alwaysUpdateLinks = true;
	(w.vault as unknown as { getConfig: (k: string) => unknown }).getConfig = (k) => (k === 'newLinkFormat' ? 'absolute' : true);
	expect((await w.service.preview('Saga'))!.blocks).toEqual(['linkFormat']);
	expect(await w.run()).toBeNull();
	expect(w.sheets()).toEqual(files);
});

test('with link updating off, sheets that are only linked by name can still move', async () => {
	const w = world({ 'Saga/Book One/Book One.storygrid': grid([]), 'Far/Book Two/Book Two.storygrid': grid([]), 'Saga/Book One/Codex/Characters/Ann.md': sheet('character', 'Ann'), 'Saga/Book One/Scenes/One.md': '[[Ann]]' });
	w.config.alwaysUpdateLinks = false;
	expect(await w.run()).toMatchObject({ moved: 1, stopped: null });
	expect(w.links().join()).not.toContain('BROKEN');
});

test('a sheet that changed between the list and the click is left alone', async () => {
	const w = world();
	const p = (await w.service.preview('Saga'))!;
	w.open.add(GARY);
	expect((await w.service.gather('Saga', p.moves))!.moved).toBe(3);
	expect(w.vault.files.has(GARY)).toBe(true);
});
