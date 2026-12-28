import { shownNotices } from '../__mocks__/obsidian';
import type StorygridPlugin from '../main';
import { linkToEntry } from '../refs/entity-link';
import { mirrorRelationChanges } from '../relation-sync';
import { seriesVault, sheet } from '../test/series-vault';
import { parseRelationLines } from '../utils/relations';
import { aliasOwnersFor } from './alias-owners';
import { EntityIndex } from './entity-index-store';
import { createEntityFile, listSharedEntities, nameSharedInSeries, newSheetPlace, sheetPlaceLabels } from './entity-manager';
import { SeriesSettings, configureSeriesScope } from './series-scope';
import { renameEntitySheet } from './sheet-rename';
import { buildProjectStructure } from '../utils/folder-builder';

/**
 * The reporter's vault (GitHub issue 5): a series folder with its Codex, a
 * book in it with a Codex of its own, a book kept elsewhere, and a standalone.
 */
const SEED = {
	'Saga/Codex/Characters/Sarah Wendish.md': sheet('character', 'Sarah Wendish', { aliases: ['Sal'] }),
	'Saga/Codex/Characters/Mary.md': sheet('character', 'Mary'),
	'Saga/Codex/Places/Harbour.md': sheet('location', 'Harbour'),
	'Saga/Book One/Book One.storygrid': '{}',
	'Saga/Book One/Codex/Characters/Gary Wendish.md': sheet('character', 'Gary Wendish'),
	'Saga/Book One/Codex/Characters/Typed by hand.md': 'No frontmatter, it only sits in the folder.',
	'Saga/Book One/Codex/Events/Storm.md': sheet('event', 'Storm'),
	'Saga/Book One/Scenes/Chapter 1.md': sheet('scene', 'Chapter 1'),
	'Saga/Book Two/Book Two.storygrid': '{}',
	'Saga/Book Two/Scenes/Chapter 1.md': sheet('scene', 'Chapter 1', { id: 'ent_c1b' }),
	'Far/Book Three/Book Three.storygrid': '{}',
	'Far/Book Three/Codex/Characters/Tom.md': sheet('character', 'Tom'),
	'Far/Book Three/Codex/Characters/Sarah Wendish.md': sheet('character', 'Sarah Wendish', { id: 'ent_sarah2' }),
	'Saga/Side/Side.storygrid': '{}',
	'Saga/Side/Codex/Characters/Side.md': sheet('character', 'Side'),
	'Solo/Solo.storygrid': '{}',
	'Solo/Codex/Characters/Zed.md': sheet('character', 'Zed'),
};
const settings: SeriesSettings = {
	isSeriesMode: true,
	seriesRegistry: { s: { name: 'Saga', rootPath: 'Saga' } },
	bookRegistry: {
		b1: { name: 'Book One', seriesId: 's', gridPath: 'Saga/Book One/Book One.storygrid' },
		b2: { name: 'Book Two', seriesId: 's', gridPath: 'Saga/Book Two/Book Two.storygrid' },
		b3: { name: 'Third', seriesId: 's', gridPath: 'Far/Book Three/Book Three.storygrid' },
	},
};
const BOOKS = ['Saga/Book One', 'Saga/Book Two', 'Far/Book Three', 'Saga'];
const EVERYONE = ['Gary Wendish', 'Mary', 'Sarah Wendish', 'Sarah Wendish', 'Tom', 'Typed by hand'];

let current: SeriesSettings;
beforeEach(() => { current = settings; configureSeriesScope(() => current); });
afterAll(() => configureSeriesScope(() => ({})));

const setup = () => {
	const v = seriesVault(SEED);
	const index = new EntityIndex(v.app);
	index.rebuild();
	return { ...v, index };
};
const names = (list: Array<{ name: string }>) => list.map((e) => e.name);

test('pickers, the Codex and @ show the same people from every book of the series', () => {
	const { app, index } = setup();
	for (const root of BOOKS) {
		expect(names(listSharedEntities(app, root, 'character'))).toEqual(EVERYONE);
		// (The Codex of the series folder also lists the separate story kept inside it.)
		expect(names(index.listShared(root, 'character')).filter((n) => n !== 'Side')).toEqual(EVERYONE);
		const seen = index.entriesFor(`${root}/Scenes/Draft.md`).filter((e) => e.kind === 'character');
		expect(names(seen).sort()).toEqual(EVERYONE);
	}
});

test('a standalone book, and a series with Series mode off, keep their own lists', () => {
	const { app, index } = setup();
	expect(names(listSharedEntities(app, 'Solo', 'character'))).toEqual(['Zed']);
	current = { ...settings, isSeriesMode: false };
	expect(names(listSharedEntities(app, 'Saga/Book One', 'character'))).toEqual(['Gary Wendish', 'Typed by hand']);
	expect(names(index.listShared('Saga/Book One', 'character'))).toEqual(['Gary Wendish', 'Typed by hand']);
	expect(names(index.entriesFor('Saga/Book One/Scenes/x.md').filter((e) => e.kind === 'character')).sort()).toEqual(['Gary Wendish', 'Typed by hand']);
});

test('a scene picker still offers only this book’s scenes', () => {
	const { app } = setup();
	expect(listSharedEntities(app, 'Saga/Book One', 'scene').map((e) => e.file.path)).toEqual(['Saga/Book One/Scenes/Chapter 1.md']);
});

test('only two sheets with the same name say where they live', () => {
	const { app } = setup();
	const list = listSharedEntities(app, 'Saga/Book One', 'character');
	expect([...sheetPlaceLabels(app, 'Saga/Book One', list)]).toEqual(expect.arrayContaining([
		['Saga/Codex/Characters/Sarah Wendish.md', 'Series'],
		['Far/Book Three/Codex/Characters/Sarah Wendish.md', 'Third'],
	]));
	expect(sheetPlaceLabels(app, 'Saga/Book One', list).size).toBe(2);
});

test('a relationship written on a book’s sheet lands on the series’ sheet too', async () => {
	const { app, file, text } = setup();
	const gary = file('Saga/Book One/Codex/Characters/Gary Wendish.md');
	const save = (projectRoot: string) => mirrorRelationChanges(app, [], {
		path: gary.path, basename: gary.basename, kind: 'character', gender: null, exists: true, projectRoot,
	}, [], parseRelationLines('Parent: [[Mary]]\nFriend: [[Tom]]\nFriend: [[Zed]]\nFriend: [[Side]]'));
	await save('Saga/Book One');
	expect(text('Saga/Codex/Characters/Mary.md')).toContain('Child: [[Gary Wendish]]');
	expect(text('Far/Book Three/Codex/Characters/Tom.md')).toContain('Friend: [[Gary Wendish]]');
	// Another project is still never written to.
	expect(text('Solo/Codex/Characters/Zed.md')).not.toContain('Gary');
	expect(text('Saga/Side/Codex/Characters/Side.md')).not.toContain('Gary');
});

test('two entries with one name: nothing is written on either by guess, and the writer is told', async () => {
	const { app, file, text } = setup();
	const save = (path: string, lines: string) => mirrorRelationChanges(app, [], {
		path, basename: file(path).basename, kind: 'character', gender: null, exists: true, projectRoot: 'Saga/Book One',
	}, [], parseRelationLines(lines));
	const twins = ['Saga/Codex/Characters/Sarah Wendish.md', 'Far/Book Three/Codex/Characters/Sarah Wendish.md'];
	const before = twins.map(text);
	shownNotices.length = 0;
	await save('Saga/Book One/Codex/Characters/Gary Wendish.md', 'Parent: [[Sarah Wendish]]');
	expect(twins.map(text)).toEqual(before);
	expect(shownNotices.join()).toContain('Sarah Wendish');
	// The other way round: a line naming Sarah would mean either of them.
	await save(twins[0], 'Friend: [[Tom]]');
	expect(text('Far/Book Three/Codex/Characters/Tom.md')).not.toContain('Sarah');
	expect(shownNotices).toHaveLength(2);
});

test('two sheets with one name: a changed word never takes the other sheet’s line off, a removed line still does', async () => {
	const { app, file, text, vault } = setup();
	const sarah = 'Saga/Codex/Characters/Sarah Wendish.md';
	const mary = 'Saga/Codex/Characters/Mary.md';
	const line = 'Friend: [[Sarah Wendish]] (intensity 8)';
	vault.files.set(mary, text(mary) + `\n## Relationships\n\n${line}\n`);
	const save = (path: string, before: string, after: string) => mirrorRelationChanges(app, [], {
		path, basename: file(path).basename, kind: 'character', gender: null, exists: true, projectRoot: 'Saga',
	}, parseRelationLines(before), parseRelationLines(after));
	await save(sarah, 'Friend: [[Mary]]', 'Enemy: [[Mary]]');
	expect(text(mary)).toContain(line);
	await save(sarah, 'Friend: [[Mary]]', '');
	expect(text(mary)).not.toContain('Sarah');
	// Sarah as the one named: the line on her sheet goes when the writer takes it off Mary's.
	vault.files.set(sarah, text(sarah) + '\n## Relationships\n\nFriend: [[Mary]]\n');
	await save(mary, 'Friend: [[Sarah Wendish]]', 'Friend: [[Sarah Wendish]]');
	expect(text(sarah)).toContain('Friend: [[Mary]]');
	await save(mary, 'Friend: [[Sarah Wendish]]', '');
	expect(text(sarah)).not.toContain('Friend: [[Mary]]');
});

test('a chapter called after a character is no second character', () => {
	const { app, vault } = setup();
	vault.seed('Saga/Book One/Scenes/Mary.md', sheet('scene', 'Mary', { id: 'ent_scene' }));
	expect(nameSharedInSeries(app, 'Saga/Book One', 'Mary')).toBe(false);
	expect(nameSharedInSeries(app, 'Saga/Book One', 'Sarah Wendish')).toBe(true);
	expect(nameSharedInSeries(app, 'Solo', 'Sarah Wendish')).toBe(false);
});

test('a link put into the text opens the picked entry, also when two share a name', () => {
	const { app } = setup();
	const from = 'Saga/Book One/Scenes/Chapter 1.md';
	expect(linkToEntry(app, 'Far/Book Three/Codex/Characters/Tom.md', 'Tom', from)).toBe('[[Tom]]');
	const links = ['Saga/Codex/Characters/Sarah Wendish.md', 'Far/Book Three/Codex/Characters/Sarah Wendish.md']
		.map((p) => ({ p, link: linkToEntry(app, p, 'Sarah Wendish', from) }));
	for (const { p, link } of links) {
		expect(app.metadataCache.getFirstLinkpathDest(link.slice(2, -2).split('|')[0], from)?.path).toBe(p);
	}
	expect(links.filter((l) => l.link.includes('|Sarah Wendish]]'))).toHaveLength(1);
	// Relationships and participants are read by name, and a standalone book links as it always did.
	const twin = 'Far/Book Three/Codex/Characters/Sarah Wendish.md';
	for (const note of ['Saga/Codex/Characters/Mary.md', 'Saga/Book One/Codex/Events/Storm.md', 'Solo/Scenes/x.md']) {
		for (const p of [twin, 'Saga/Codex/Characters/Sarah Wendish.md']) expect(linkToEntry(app, p, 'Sarah Wendish', note)).toBe('[[Sarah Wendish]]');
	}
});

test('another story kept inside the series folder is never offered in a book, only in the series’ own Codex', () => {
	const { app, index } = setup();
	const has = (list: Array<{ name: string }>) => names(list).includes('Side');
	expect(has(listSharedEntities(app, 'Saga/Book One', 'character'))).toBe(false);
	expect(has(listSharedEntities(app, 'Saga', 'character'))).toBe(false);
	expect(has(index.entriesFor('Saga/Book One/Scenes/x.md'))).toBe(false);
	expect(has(index.listShared('Saga/Book One', 'character'))).toBe(false);
	expect(has(index.listShared('Saga', 'character'))).toBe(true);
});

test('the index tells what is built on it when it had to start over', () => {
	const { index } = setup();
	const told = jest.fn();
	index.onRebuilt = told;
	index.listShared('Saga', 'character');
	expect(told).not.toHaveBeenCalled();
	current = { ...settings, seriesRegistry: {} };
	index.listShared('Saga/Book One', 'character');
	expect(told).toHaveBeenCalledTimes(1);
});

test('a new alias is checked against the whole series, also a book kept elsewhere', () => {
	const { app, index } = setup();
	const plugin = { app, entityIndex: index } as unknown as StorygridPlugin;
	const owners = aliasOwnersFor(plugin, null, 'Far/Book Three');
	expect(owners.find((o) => o.aliases.includes('Sal'))?.path).toBe('Saga/Codex/Characters/Sarah Wendish.md');
	expect(owners.some((o) => o.name === 'Zed')).toBe(false);
});

test('a series added in Settings counts right away, without a restart', () => {
	const { index } = setup();
	current = { ...settings, seriesRegistry: {} };
	index.rebuild();
	expect(index.getAllEntities().some((e) => e.name === 'Harbour')).toBe(false);
	current = settings;
	expect(names(index.listShared('Saga/Book Two', 'location'))).toEqual(['Harbour']);
});

describe('new sheets go to the one shared Codex', () => {
	const make = async (root: string, kind: 'character' | 'location' | 'setup' | 'event' | 'research', name: string, on?: SeriesSettings) => {
		if (on) current = on;
		const { app } = setup();
		return (await createEntityFile(app, root, kind, name, [])).path;
	};

	test('characters, places and setups made in any book are saved with the series', async () => {
		expect(await make('Saga/Book Two', 'character', 'Ann')).toBe('Saga/Codex/Characters/Ann.md');
		expect(await make('Far/Book Three', 'location', 'Mill')).toBe('Saga/Codex/Places/Mill.md');
		expect(await make('Saga/Book One', 'setup', 'The key')).toMatch(/^Saga\/Codex\/[^/]+\/The key\.md$/);
	});

	test('events and research stay with their book', async () => {
		expect(await make('Saga/Book Two', 'event', 'Flood')).toBe('Saga/Book Two/Codex/Events/Flood.md');
		expect(await make('Saga/Book Two', 'research', 'Tides')).toMatch(/^Saga\/Book Two\/Codex\//);
	});

	test('standalone, or Series mode off: the book’s own folder, as before', async () => {
		expect(await make('Solo', 'character', 'Ann')).toBe('Solo/Codex/Characters/Ann.md');
		expect(await make('Saga/Book Two', 'character', 'Ann', { ...settings, isSeriesMode: false })).toBe('Saga/Book Two/Codex/Characters/Ann.md');
	});

	test('a name used anywhere in the series becomes "Name 2", never an overwrite', async () => {
		const { app, text } = setup();
		const before = text('Saga/Book One/Codex/Characters/Gary Wendish.md');
		// Gary's sheet sits in Book One; the new one would be saved in the series folder.
		const made = await createEntityFile(app, 'Saga/Book Two', 'character', 'gary wendish', []);
		expect(made.path).toBe('Saga/Codex/Characters/gary wendish 2.md');
		expect(text('Saga/Book One/Codex/Characters/Gary Wendish.md')).toBe(before);
		expect((await createEntityFile(app, 'Saga', 'character', 'Gary Wendish', [])).path).toBe('Saga/Codex/Characters/Gary Wendish 3.md');
		// The same event name in two books is fine: each book has its own.
		expect((await createEntityFile(app, 'Saga/Book Two', 'event', 'Storm', [])).path).toBe('Saga/Book Two/Codex/Events/Storm.md');
	});

	test('pictures are placed with the sheet: same folder and name as the save uses', () => {
		const { app } = setup();
		expect(newSheetPlace(app, 'Saga/Book One', 'character', 'Tom')).toEqual({
			root: 'Saga', folder: 'Saga/Codex/Characters', sheetName: 'Tom 2', path: 'Saga/Codex/Characters/Tom 2.md',
		});
	});

	test('renaming onto a name used elsewhere in the series is refused, a new spelling of its own name is not', async () => {
		const { app, file, vault } = setup();
		const gary = file('Saga/Book One/Codex/Characters/Gary Wendish.md');
		const before = vault.files.get(gary.path);
		expect(await renameEntitySheet(app, gary, 'Tom')).toBe('taken');
		expect(vault.files.get('Saga/Book One/Codex/Characters/Gary Wendish.md')).toBe(before);
		// Two sheets already share this name: correcting its capitals must still work.
		expect(await renameEntitySheet(app, file('Far/Book Three/Codex/Characters/Sarah Wendish.md'), 'Sarah wendish')).toBe('renamed');
		expect(await renameEntitySheet(app, gary, 'Gareth')).toBe('renamed');
	});

	test('a new series makes one Codex, in the series folder, and none in the books', async () => {
		const { app, vault } = seriesVault({});
		for (const book of ['One', 'Two']) await buildProjectStructure(app, 'Stories/New Saga', book, 'Stories/New Saga');
		expect([...vault.folders].filter((f) => f.endsWith('/Codex'))).toEqual(['Stories/New Saga/Codex']);
		expect(vault.folders.has('Stories/New Saga/Codex/Characters')).toBe(true);
		expect(vault.folders.has('Stories/New Saga/Two/Scenes')).toBe(true);
		await buildProjectStructure(app, 'Stories', 'Alone');
		expect(vault.folders.has('Stories/Alone/Codex/Places')).toBe(true);
	});
});
