import { seriesVault, sheet } from '../test/series-vault';
import { EntityIndex } from './entity-index-store';
import { listSharedEntities, sheetPlaceLabels } from './entity-manager';
import { linkToEntry } from '../refs/entity-link';
import { collectTimelineData } from '../timeline/timeline-events';
import { SeriesSettings, configureSeriesScope } from './series-scope';

/** Every list a writer picks from reaches their own story's sheets, and only those. */
const settings: SeriesSettings = {
	isSeriesMode: true,
	seriesRegistry: { s: { name: 'Saga', rootPath: 'Stories/Saga' }, e: { name: 'Empty', rootPath: 'Stories/Empty' } },
	bookRegistry: {
		b1: { name: 'Book One', seriesId: 's', gridPath: 'Stories/Saga/Book One/a.storygrid' },
		n1: { name: 'New One', seriesId: 'e', gridPath: 'Stories/Empty/New One/n.storygrid' },
		n2: { name: 'New Two', seriesId: 'e', gridPath: 'Stories/Empty/New Two/n.storygrid' },
	},
};
let current: SeriesSettings;
beforeEach(() => { current = settings; configureSeriesScope(() => current); });
afterAll(() => configureSeriesScope(() => ({})));

const open = (seed: Record<string, string>) => {
	const v = seriesVault(seed);
	const index = new EntityIndex(v.app);
	index.rebuild();
	return { ...v, index, seen: (note: string) => index.entriesFor(note).map((e) => e.name).sort() };
};

describe('what a note in a story without sheets is offered', () => {
	const SEED = {
		'Stories/Saga/Codex/Characters/Sarah.md': sheet('character', 'Sarah'),
		'Stories/Saga/Book One/a.storygrid': '{}',
		'Stories/Saga/Side/side.storygrid': '{}',
		'Stories/Old/old.storygrid': '{}',
		'Stories/Old/Codex/Characters/Zed.md': sheet('character', 'Zed'),
		'Stories/New/new.storygrid': '{}',
		'Stories/New/Scenes/One.md': sheet('scene', 'One'),
		'Stories/Empty/New One/n.storygrid': '{}',
		'Stories/Empty/New Two/n.storygrid': '{}',
		'Stories/Empty/New Two/Scenes/Two.md': sheet('scene', 'Two'),
	};

	test('a new standalone book: only what is its own, never the people of the story next to it', () => {
		const { seen } = open(SEED);
		expect(seen('Stories/New/Scenes/Draft.md')).toEqual(['One']);
		expect(seen('Stories/Old/Scenes/Draft.md')).toEqual(['Zed']);
	});

	test('a new series: its own books, nobody else', () => {
		expect(open(SEED).seen('Stories/Empty/New One/Scenes/Draft.md')).toEqual(['Two']);
	});

	test('a separate story kept inside a series folder does not borrow the series’ people', () => {
		expect(open(SEED).seen('Stories/Saga/Side/Scenes/Draft.md')).toEqual([]);
	});

	test('a second grid kept inside a book has the people of that book and its series', () => {
		const { seen } = open({ ...SEED, 'Stories/Saga/Book One/Part Two/b.storygrid': '{}', 'Stories/Saga/Book One/Codex/Characters/Tom.md': sheet('character', 'Tom') });
		expect(seen('Stories/Saga/Book One/Part Two/Scenes/Draft.md')).toEqual(['Sarah', 'Tom']);
		expect(seen('Stories/Saga/Side/Scenes/Draft.md')).toEqual([]);
	});

	test('two of one name in a second grid inside a book: the book’s own first, each with its place, and the link opens the one picked', () => {
		const mine = 'Stories/Saga/Book One/Codex/Characters/Sarah.md';
		const { app, index } = open({ ...SEED, 'Stories/Saga/Book One/Part Two/b.storygrid': '{}', [mine]: sheet('character', 'Sarah', { id: 'ent_mine' }) });
		const note = 'Stories/Saga/Book One/Part Two/Scenes/Draft.md';
		const entries = index.entriesFor(note);
		expect(entries.map((e) => e.file.path)).toEqual([mine, 'Stories/Saga/Codex/Characters/Sarah.md']);
		expect(sheetPlaceLabels(app, 'Stories/Saga/Book One/Part Two', entries).get(mine)).toBe('Book One');
		for (const e of entries) {
			const target = linkToEntry(app, e.file.path, 'Sarah', note).slice(2, -2).split('|')[0];
			expect(app.metadataCache.getFirstLinkpathDest(target, note)?.path).toBe(e.file.path);
		}
	});

	test('a series book at the top of the vault lends nothing to another story', () => {
		current = { ...settings, bookRegistry: { ...settings.bookRegistry, top: { name: 'Top', seriesId: 's', gridPath: 'top.storygrid' } } };
		const { seen } = open({ ...SEED, 'top.storygrid': '{}', 'Codex/Characters/Ida.md': sheet('character', 'Ida') });
		expect(seen('Stories/New/Scenes/Draft.md')).toEqual(['One']);
	});

	test('a project at the top of the vault is shared by the grids in its folders, but never by a series', () => {
		const { seen } = open({
			'main.storygrid': '{}', 'Codex/Characters/Ida.md': sheet('character', 'Ida'), 'Part Two/b.storygrid': '{}',
			'Other/o.storygrid': '{}', 'Other/Codex/Characters/Zed.md': sheet('character', 'Zed'),
			'Stories/Empty/New One/n.storygrid': '{}',
		});
		expect(seen('Part Two/Scenes/Draft.md')).toEqual(['Ida']);
		expect(seen('Stories/Empty/New One/Scenes/Draft.md')).toEqual([]);
	});

	test('its first own sheet shows at once', () => {
		const { seen } = open({ ...SEED, 'Stories/New/Codex/Characters/Ann.md': sheet('character', 'Ann') });
		expect(seen('Stories/New/Scenes/Draft.md')).toEqual(['Ann', 'One']);
	});

	test('a project folder around it still counts: a shared Codex further up, with Series mode off', () => {
		current = { ...settings, isSeriesMode: false };
		const { seen } = open({ ...SEED, 'Stories/Saga/Book Two/b.storygrid': '{}', 'Stories/Saga/Book Two/Codex/Characters/Tom.md': sheet('character', 'Tom') });
		expect(seen('Stories/Saga/Book One/Scenes/Draft.md')).toEqual(['Sarah', 'Tom']);
	});

	test('a note outside every story still finds the whole vault', () => {
		expect(open(SEED).seen('Daily/Today.md')).toEqual(['One', 'Sarah', 'Two', 'Zed']);
	});
});

describe('Book One lives in the series folder itself, Book Two inside it', () => {
	const SEED = {
		'Stories/Saga/a.storygrid': '{}',
		'Stories/Saga/Codex/Events/The Fall.md': sheet('event', 'The Fall'),
		'Stories/Saga/Codex/Characters/Sarah.md': '---\nstorygrid-type: character\nborn: \'{"year":1100}\'\n---\n',
		'Stories/Saga/Scenes/One.md': sheet('scene', 'One'),
		'Stories/Saga/Two/b.storygrid': '{}',
		'Stories/Saga/Two/Codex/Events/The War.md': sheet('event', 'The War'),
		'Stories/Saga/Two/Codex/Characters/Tom.md': '---\nstorygrid-type: character\nborn: \'{"year":1200}\'\n---\n',
		'Stories/Saga/Two/Scenes/Two.md': sheet('scene', 'Two'),
	};
	beforeEach(() => {
		current = { ...settings, bookRegistry: {
			b1: { name: 'Book One', seriesId: 's', gridPath: 'Stories/Saga/a.storygrid' },
			b2: { name: 'Book Two', seriesId: 's', gridPath: 'Stories/Saga/Two/b.storygrid' },
		} };
	});

	test('each Timeline has its own events, and the births of everyone in the series', () => {
		const { app } = open(SEED);
		const one = collectTimelineData(app, 'Stories/Saga');
		const two = collectTimelineData(app, 'Stories/Saga/Two');
		expect(one.undated.map((e) => e.name)).toEqual(['The Fall']);
		expect(two.undated.map((e) => e.name)).toEqual(['The War']);
		expect(one.dated.map((e) => [e.name, !!e.elsewhere])).toEqual([['Sarah — born', false], ['Tom — born', true]]);
		expect(two.dated.map((e) => [e.name, !!e.elsewhere])).toEqual([['Sarah — born', true], ['Tom — born', false]]);
	});

	test('the chapter picker and Activity show its own chapters; characters stay shared', () => {
		const { app, index } = open(SEED);
		const names = (list: Array<{ name: string }>) => list.map((e) => e.name);
		expect(names(listSharedEntities(app, 'Stories/Saga', 'scene'))).toEqual(['One']);
		expect(names(index.listOwn('Stories/Saga', 'scene'))).toEqual(['One']);
		expect(names(index.listOwn('Stories/Saga', 'event'))).toEqual(['The Fall']);
		expect(names(index.listShared('Stories/Saga', 'character'))).toEqual(['Sarah', 'Tom']);
	});
});
