import type { StorygridSettings } from '../grid-data';
import { applyPathMove } from '../utils/project-move';
import {
	SeriesSettings, bookHolds, cleanFolderPath, codexScopeFor, newSheetRoot, placeOfSheet, repeatedNames, scopeHoldsPath, scopeHoldsRoot,
	manuscriptRoots, staysWithBook, tidySeriesFolders, withoutReplacedBooks,
} from './series-scope';

const settings = (over: Partial<SeriesSettings> = {}): SeriesSettings => ({
	isSeriesMode: true,
	seriesRegistry: {
		s1: { name: 'The Wendish Saga', rootPath: 'Saga' },
		s2: { name: 'Other Series', rootPath: 'Other' },
	},
	bookRegistry: {
		b1: { name: 'Book One', seriesId: 's1', gridPath: 'Saga/Book One/Book One.storygrid' },
		b2: { name: 'Book Two', seriesId: 's1', gridPath: 'Elsewhere/Book Two/Book Two.storygrid' },
		b3: { name: 'Other Book', seriesId: 's2', gridPath: 'Other/Other Book/Other Book.storygrid' },
		b4: { name: 'Not made yet', seriesId: 's1', gridPath: '' },
	},
	...over,
});
const ROOTS = ['Saga', 'Saga/Book One', 'Elsewhere/Book Two', 'Other', 'Other/Other Book', 'Solo'];
const holds = (root: string, path: string, s = settings(), roots = ROOTS) => scopeHoldsPath(codexScopeFor(root, s), path, roots);

describe('which folders hold the Codex for a book', () => {
	test('a book in a series: the series folder and every book of it, also one outside the folder', () => {
		const scope = codexScopeFor('Saga/Book One', settings());
		expect(scope).toMatchObject({ seriesId: 's1', home: 'Saga', folders: ['Saga', 'Elsewhere/Book Two'] });
		expect(holds('Saga/Book One', 'Saga/Codex/Characters/Sarah.md')).toBe(true);
		expect(holds('Saga/Book One', 'Saga/Book One/Codex/Characters/Gary.md')).toBe(true);
		expect(holds('Saga/Book One', 'Elsewhere/Book Two/Codex/Characters/Tom.md')).toBe(true);
	});

	test('the outside book and the series folder give the same answer as the nested book', () => {
		const a = codexScopeFor('Saga/Book One', settings());
		expect(codexScopeFor('Elsewhere/Book Two', settings())).toEqual(a);
		expect(codexScopeFor('Saga', settings())).toEqual(a);
	});

	test('nothing from another series, a standalone book or a similar folder name', () => {
		expect(holds('Saga/Book One', 'Other/Codex/Characters/X.md')).toBe(false);
		expect(holds('Saga/Book One', 'Solo/Codex/Characters/X.md')).toBe(false);
		expect(holds('Saga/Book One', 'Saga 2/Codex/Characters/X.md')).toBe(false);
		expect(holds('Saga/Book One', 'Elsewhere/Notes.md')).toBe(false);
	});

	test('a standalone book: only its own folder', () => {
		expect(codexScopeFor('Solo', settings())).toMatchObject({ seriesId: null, home: 'Solo', folders: ['Solo'] });
		expect(holds('Solo', 'Solo/Codex/Characters/X.md')).toBe(true);
		expect(holds('Solo', 'Saga/Codex/Characters/Sarah.md')).toBe(false);
	});

	test('an unregistered story inside the series folder stands alone; only a screen on the whole series folder still lists it', () => {
		const roots = [...ROOTS, 'Saga/Side Story'];
		expect(codexScopeFor('Saga/Side Story', settings()).seriesId).toBeNull();
		expect(holds('Saga/Side Story', 'Saga/Codex/Characters/Sarah.md', settings(), roots)).toBe(false);
		for (const root of ['Saga', 'Saga/Book One', 'Elsewhere/Book Two']) {
			expect(holds(root, 'Saga/Side Story/Codex/Characters/X.md', settings(), roots)).toBe(false);
		}
		const scope = codexScopeFor('Saga', settings());
		expect(scopeHoldsRoot(scope, 'Saga/Side Story', true)).toBe(true);
		expect(scopeHoldsRoot(scope, 'Solo', true)).toBe(false);
	});

	test('Series mode off: every folder on its own', () => {
		const off = settings({ isSeriesMode: false });
		expect(codexScopeFor('Saga/Book One', off)).toMatchObject({ seriesId: null, home: 'Saga/Book One', folders: ['Saga/Book One'] });
		expect(holds('Saga/Book One', 'Saga/Codex/Characters/Sarah.md', off)).toBe(false);
		// The series folder still sees what is inside it, as any folder does.
		expect(holds('Saga', 'Saga/Book One/Codex/Characters/Gary.md', off)).toBe(true);
	});

	test('Book 1 whose grid sits in the series folder itself', () => {
		const s = settings({ bookRegistry: {
			b1: { name: 'Book One', seriesId: 's1', gridPath: 'Saga/Book One.storygrid' },
			b2: { name: 'Book Two', seriesId: 's1', gridPath: 'Saga/Book Two/Book Two.storygrid' },
		} });
		const roots = ['Saga', 'Saga/Book Two'];
		expect(codexScopeFor('Saga', s)).toMatchObject({ seriesId: 's1', home: 'Saga', folders: ['Saga'] });
		expect(holds('Saga', 'Saga/Book Two/Codex/Characters/X.md', s, roots)).toBe(true);
		expect(holds('Saga/Book Two', 'Saga/Codex/Characters/Y.md', s, roots)).toBe(true);
	});

	test('a book at the top of the vault does not pull in every other project', () => {
		const s = settings({ bookRegistry: {
			b1: { name: 'Loose', seriesId: 's1', gridPath: 'Loose.storygrid' },
			b2: { name: 'Book Two', seriesId: 's1', gridPath: 'Saga/Book Two/Book Two.storygrid' },
		} });
		const roots = ['', 'Saga', 'Saga/Book Two', 'Solo'];
		expect(holds('Saga/Book Two', 'Codex/Characters/X.md', s, roots)).toBe(true);
		expect(holds('', 'Saga/Codex/Characters/Y.md', s, roots)).toBe(true);
		expect(holds('Saga/Book Two', 'Solo/Codex/Characters/Z.md', s, roots)).toBe(false);
		expect(newSheetRoot('', 'character', s)).toBe('Saga');
	});

	test('a series folder of "/" never turns the whole vault into that series', () => {
		const s = settings({ seriesRegistry: { s1: { name: 'S', rootPath: '/' } } });
		expect(codexScopeFor('Saga/Book One', s).seriesId).toBeNull();
		expect(holds('Saga/Book One', 'Solo/Codex/Characters/X.md', s)).toBe(false);
		expect(newSheetRoot('Saga/Book One', 'character', s)).toBe('Saga/Book One');
	});

	test('another series nested inside this one keeps its own sheets', () => {
		const s = settings({ seriesRegistry: { s1: { name: 'S', rootPath: 'Saga' }, s2: { name: 'In', rootPath: 'Saga/Inner' } }, bookRegistry: {
			b1: { name: 'Book One', seriesId: 's1', gridPath: 'Saga/Book One/a.storygrid' },
			b2: { name: 'Inner book', seriesId: 's2', gridPath: 'Saga/Inner/Book/b.storygrid' },
		} });
		const scope = codexScopeFor('Saga', s);
		for (const r of ['Saga/Inner', 'Saga/Inner/Book']) expect(scopeHoldsRoot(scope, r, true)).toBe(false);
	});

	test('a folder typed with slashes in Settings is the same folder', () => {
		const s = settings({ seriesRegistry: { s1: { name: 'S', rootPath: '/Saga/' } } });
		expect(codexScopeFor('Saga', s).home).toBe('Saga');
		expect(codexScopeFor('Saga/Book One', s).home).toBe('Saga');
	});

	test('a book whose series was deleted stands alone', () => {
		expect(codexScopeFor('Saga/Book One', settings({ seriesRegistry: {} })).seriesId).toBeNull();
	});
});

describe('the series folder as saved in Settings', () => {
	test('slashes and capitals are put right once; a bare "/" is left alone', () => {
		expect(['/Saga/', 'Stories//Saga', ' Saga ', 'A\\B', '/'].map(cleanFolderPath)).toEqual(['Saga', 'Stories/Saga', 'Saga', 'A/B', '']);
		const s: SeriesSettings = { seriesRegistry: { a: { name: 'A', rootPath: '/saga/' }, b: { name: 'B', rootPath: '/' }, c: { name: 'C', rootPath: 'C' } } };
		expect(tidySeriesFolders(s, (p) => (p === 'saga' ? 'Saga' : p))).toBe(true);
		expect(Object.values(s.seriesRegistry!).map((x) => x.rootPath)).toEqual(['Saga', '/', 'C']);
		expect(tidySeriesFolders(s)).toBe(false);
	});

	test('to-dos, goals and the open story kept under the old spelling come along', () => {
		for (const [old, real] of [['Saga/', 'Saga'], ['saga', 'Saga']]) {
			const s = {
				seriesRegistry: { a: { name: 'A', rootPath: old } }, activeProjectRoot: old,
				dashboard: { goals: {}, todos: { [old]: [{ id: 't1', text: 'x', done: false }] }, typedWords: { [old]: { '2026-01-01': 5 } }, streaks: {} },
			} as unknown as StorygridSettings;
			tidySeriesFolders(s, () => real, (oldPath, newPath) => { applyPathMove(s, { oldPath, newPath, isFolder: true }); });
			expect(s.seriesRegistry!.a.rootPath).toBe(real);
			expect(s.dashboard!.todos[real]).toHaveLength(1);
			expect(s.dashboard!.typedWords[real]).toEqual({ '2026-01-01': 5 });
			expect(s.activeProjectRoot).toBe(real);
		}
	});

	test('a second grid in a folder of a book still belongs to that book', () => {
		const scope = codexScopeFor('Saga/Book One', settings());
		expect(scopeHoldsRoot(scope, 'Saga/Book One/Subplots')).toBe(true);
		expect(scopeHoldsRoot(scope, 'Elsewhere/Book Two/Subplots')).toBe(true);
		expect(scopeHoldsRoot(scope, 'Saga/Side Story')).toBe(false);
	});

	test('a new story in the folder of a deleted book is not pulled into the series; a missing grid alone keeps its book', () => {
		const here = new Set(['Saga/Book One/Book One.storygrid', 'Other/Other Book/Other Book.storygrid']);
		const exists = (p: string) => here.has(p);
		expect(withoutReplacedBooks(settings(), exists, () => [...here]).bookRegistry).toHaveProperty('b2');
		here.add('Elsewhere/Book Two/New Novel.storygrid');
		const live = withoutReplacedBooks(settings(), exists, () => [...here]);
		expect(live.bookRegistry).not.toHaveProperty('b2');
		expect(live.bookRegistry).toHaveProperty('b1');
		expect(codexScopeFor('Elsewhere/Book Two', live).seriesId).toBeNull();
	});
});

describe('where a new sheet goes', () => {
	test('world sheets go to the series; scenes, events and research stay with the book', () => {
		for (const kind of ['character', 'location', 'faction', 'item', 'setup']) {
			expect(newSheetRoot('Saga/Book One', kind, settings())).toBe('Saga');
			expect(newSheetRoot('Elsewhere/Book Two', kind, settings())).toBe('Saga');
		}
		for (const kind of ['scene', 'event', 'research']) {
			expect(staysWithBook(kind)).toBe(true);
			expect(newSheetRoot('Saga/Book One', kind, settings())).toBe('Saga/Book One');
		}
	});

	test('standalone, or Series mode off: the book’s own folder', () => {
		expect(newSheetRoot('Solo', 'character', settings())).toBe('Solo');
		expect(newSheetRoot('Saga/Book One', 'character', settings({ isSeriesMode: false }))).toBe('Saga/Book One');
	});
});

describe('whose scenes a screen counts', () => {
	test('a book, a standalone story and Series mode off: its own folder', () => {
		expect(manuscriptRoots('Saga/Book One', settings())).toEqual(['Saga/Book One']);
		expect(manuscriptRoots('Solo', settings())).toEqual(['Solo']);
		expect(manuscriptRoots('', settings())).toEqual(['']);
		expect(manuscriptRoots('Saga', settings({ isSeriesMode: false }), true)).toEqual(['Saga']);
	});

	test('a whole series: every book in order, also one outside the folder, then the series folder', () => {
		expect(manuscriptRoots('Saga', settings())).toEqual(['Saga/Book One', 'Elsewhere/Book Two', 'Saga']);
	});

	test('Book 1 living in the series folder: that book, or all of them when the whole series is asked for', () => {
		const s = settings({ bookRegistry: {
			b1: { name: 'Book One', seriesId: 's1', gridPath: 'Saga/Book One.storygrid' },
			b2: { name: 'Book Two', seriesId: 's1', gridPath: 'Saga/Book Two/Book Two.storygrid' },
		} });
		expect(manuscriptRoots('Saga', s)).toEqual(['Saga']);
		expect(manuscriptRoots('Saga', s, true)).toEqual(['Saga', 'Saga/Book Two']);
		expect(manuscriptRoots('Saga/Book Two', s, true)).toEqual(['Saga/Book Two']);
	});
});

describe('labels for sheets with the same name', () => {
	const scope = codexScopeFor('Saga/Book One', settings());
	test('the series, the book by its own name, or the folder of an unregistered story', () => {
		expect(placeOfSheet(scope, 'Saga/Codex/Characters/Sarah.md', ROOTS)).toEqual({ in: 'series' });
		expect(placeOfSheet(scope, 'Saga/Book One/Codex/Characters/Sarah.md', ROOTS)).toEqual({ in: 'book', name: 'Book One' });
		expect(placeOfSheet(scope, 'Elsewhere/Book Two/Codex/Characters/Sarah.md', ROOTS)).toEqual({ in: 'book', name: 'Book Two' });
		expect(placeOfSheet(scope, 'Saga/Side/Codex/Characters/Sarah.md', [...ROOTS, 'Saga/Side'])).toEqual({ in: 'book', name: 'Side' });
	});

	test('only names that occur twice, whatever their capitals', () => {
		expect([...repeatedNames(['Sarah', 'Gary', 'sarah', 'Tom'])]).toEqual(['sarah']);
	});
});

describe('a book that lives in the series folder itself', () => {
	const first = {
		isSeriesMode: true,
		seriesRegistry: { s: { name: 'Saga', rootPath: 'Saga' } },
		bookRegistry: {
			b1: { name: 'One', seriesId: 's', gridPath: 'Saga/one.storygrid' },
			b2: { name: 'Two', seriesId: 's', gridPath: 'Saga/Two/two.storygrid' },
			b3: { name: 'Far', seriesId: 's', gridPath: 'Far/far.storygrid' },
		},
	};
	const holds = (root: string, path: string, settings: SeriesSettings = first) => bookHolds(root, settings)(path);

	test('has its own chapters and events, not those of the books inside it', () => {
		expect(holds('Saga', 'Saga/Codex/Events/Fall.md')).toBe(true);
		expect(holds('Saga', 'Saga/Scenes/Act One/A.md')).toBe(true);
		expect(holds('Saga', 'Saga/Two/Codex/Events/War.md')).toBe(false);
		// A grid that is no registered book hides nothing of Book One.
		expect(holds('Saga', 'Saga/Side/Scenes/A.md')).toBe(true);
		expect(holds('Saga', 'Far/Codex/Events/X.md')).toBe(false);
	});

	test('a book in its own folder keeps everything in there, a second grid too', () => {
		expect(holds('Saga/Two', 'Saga/Two/Codex/Events/War.md')).toBe(true);
		expect(holds('Saga/Two', 'Saga/Two/Draft/Scenes/A.md')).toBe(true);
		expect(holds('Saga/Two', 'Saga/Codex/Events/Fall.md')).toBe(false);
	});

	test('a series folder that is no book, a standalone book and Series mode off: everything inside', () => {
		const { b1: _b1, ...rest } = first.bookRegistry;
		expect(holds('Saga', 'Saga/Two/Codex/Events/War.md', { ...first, bookRegistry: rest })).toBe(true);
		expect(holds('Saga', 'Saga/Two/Codex/Events/War.md', { ...first, isSeriesMode: false })).toBe(true);
		expect(holds('Solo', 'Solo/Part/Scenes/A.md')).toBe(true);
		expect(holds('', 'Anywhere/A.md')).toBe(true);
	});
});
