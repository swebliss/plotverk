import { seriesVault, sheet } from '../test/series-vault';
import { EntityIndex } from './entity-index-store';
import { kindForFile, listEntities, listSharedEntitiesOf } from './entity-manager';
import { SeriesSettings, configureSeriesScope } from './series-scope';
import { ReferenceIndex, refIdOf } from '../refs/reference-index';
import { linksByNameOnly } from '../refs/entity-link';
import { collectTimelineData } from '../timeline/timeline-events';
import { RelationSync, mirrorRelationChanges, mirrorTarget } from '../relation-sync';
import type { TFile } from 'obsidian';
import { parseRelationLines } from '../utils/relations';
import { applyFields, parseBody, renderBody } from './entity-body';

/** Notes a writer made by hand in a Codex folder, in Obsidian's own file list. */
const settings: SeriesSettings = {
	isSeriesMode: true,
	seriesRegistry: { s: { name: 'Saga', rootPath: 'Saga' } },
	bookRegistry: { b1: { name: 'Book One', seriesId: 's', gridPath: 'Saga/Book One/a.storygrid' } },
};
beforeEach(() => configureSeriesScope(() => settings));
afterAll(() => configureSeriesScope(() => ({})));

const SEED = {
	'Saga/Codex/Characters/Villains/Vex.md': 'Tall, cold.\r\n\r\n> a quote of mine\r\n',
	'Saga/Codex/Events/War/The Siege.md': 'It rained.',
	'Saga/Book One/a.storygrid': '{}',
	'Saga/Book One/Codex/Characters/Sarah.md': sheet('character', 'Sarah'),
	'Saga/Book One/Codex/Events/The Fall.md': '---\ndate: \'{"year":1200}\'\n---\nWalls came down.',
	'Saga/Book One/Scenes/One.md': 'Then [[Vex]] came.',
	'Saga/Book One/Scenes/Act Two/Loose.md': 'Not a Codex note.',
	'Solo/solo.storygrid': '{}',
	'Solo/Codex/Characters/Family/Uncles/Bo.md': '',
	'Solo/Notes/Codex ideas.md': 'nothing',
};

const open = (seed: Record<string, string> = SEED) => {
	const v = seriesVault(seed);
	const index = new EntityIndex(v.app);
	index.rebuild();
	const refs = new ReferenceIndex(v.app, index);
	refs.rebuild();
	return { ...v, index, refs };
};

test('a note in a sub-folder is in the Codex, the @ list and the pickers, as what its Codex folder says', () => {
	const { app, index, file } = open();
	expect(index.listShared('Saga/Book One', 'character').map((e) => e.name)).toEqual(['Sarah', 'Vex']);
	expect(index.list('Solo', 'character').map((e) => e.name)).toEqual(['Bo']);
	expect(index.entriesFor('Saga/Book One/Scenes/One.md').map((e) => e.name)).toEqual(expect.arrayContaining(['Vex', 'Sarah', 'The Fall']));
	expect(listSharedEntitiesOf(app, 'Saga/Book One', ['character']).map((e) => e.name)).toEqual(['Sarah', 'Vex']);
	expect(listEntities(app, 'Solo', 'character').map((e) => e.name)).toEqual(['Bo']);
	expect(kindForFile(app, file('Solo/Codex/Characters/Family/Uncles/Bo.md'))).toBe('character');
	expect(kindForFile(app, file('Solo/Notes/Codex ideas.md'))).toBeNull();
	expect(kindForFile(app, file('Saga/Book One/Scenes/Act Two/Loose.md'))).toBeNull();
});

test('Scan for Codex mentions knows it at once, and nothing is written into it', () => {
	const { refs, index, text } = open();
	const names = refs.buildMatchableEntitiesFor('Saga/Book One/Scenes/One.md').map((m) => m.names[0]);
	expect(names).toEqual(expect.arrayContaining(['Vex', 'Sarah']));
	const vex = index.getAllEntities().find((e) => e.name === 'Vex')!;
	expect(vex.entityId).toBeNull();
	expect(refs.getEntityScenes(refIdOf(vex))).toEqual(['Saga/Book One/Scenes/One.md']);
	expect(text('Saga/Codex/Characters/Villains/Vex.md')).toBe(SEED['Saga/Codex/Characters/Villains/Vex.md']);
});

test('made while Obsidian is open, moved in, renamed, given an id, moved out: always known by what it is now', async () => {
	const { app, vault, file, refs, index } = open();
	const known = () => refs.buildMatchableEntities().map((m) => m.names[0]).sort();
	await vault.create('Solo/Codex/Characters/Ann.md', '');
	index.handleCreate(file('Solo/Codex/Characters/Ann.md'));
	refs.handleChange(file('Solo/Codex/Characters/Ann.md'));
	expect(known()).toContain('Ann');

	const move = async (from: string, to: string) => {
		const f = file(from);
		await app.fileManager.renameFile(f, to);
		index.handleRename(f, from);
		refs.handleRename(f, from);
	};
	await move('Saga/Codex/Characters/Villains/Vex.md', 'Saga/Codex/Characters/Vexor.md');
	expect(known()).toContain('Vexor');
	expect(known()).not.toContain('Vex');
	const path = 'Saga/Codex/Characters/Vexor.md';
	expect(refs.getEntityScenes(path)).toEqual(['Saga/Book One/Scenes/One.md']);

	await vault.modify(file(path), '---\nstorygrid-id: ent_vex\n---\nTall.');
	index.handleChange(file(path));
	refs.handleChange(file(path));
	expect(refs.getEntityIdForPath(path)).toBe('ent_vex');
	expect(refs.getEntityScenes('ent_vex')).toEqual(['Saga/Book One/Scenes/One.md']);
	expect(refs.getSceneMentions('Saga/Book One/Scenes/One.md')).toEqual(['ent_vex']);

	await move('Solo/Codex/Characters/Ann.md', 'Solo/Notes/Ann.md');
	expect(known()).not.toContain('Ann');
	await move('Solo/Notes/Ann.md', 'Solo/Codex/Characters/Family/Ann.md');
	expect(known()).toContain('Ann');
});

test('the Timeline shows events made by hand, with their date or among the undated ones', () => {
	const { app } = open();
	const book = collectTimelineData(app, 'Saga/Book One');
	expect(book.dated.map((e) => e.name)).toEqual(['The Fall']);
	expect(collectTimelineData(app, 'Saga').undated.map((e) => e.name)).toEqual(['The Siege']);
});

test('a relationship reaches it, and every word already in it stays', async () => {
	const { app, text } = open();
	const owner = { path: 'Saga/Book One/Codex/Characters/Sarah.md', basename: 'Sarah', kind: 'character', gender: null, exists: true, projectRoot: 'Saga/Book One' } as const;
	const lines = parseRelationLines('- Friend: [[Vex]]');
	expect(mirrorTarget(app, [], owner, lines[0]).word).toBe('Friend');
	await mirrorRelationChanges(app, [], owner, [], lines);
	const after = text('Saga/Codex/Characters/Villains/Vex.md');
	expect(after).toContain('Tall, cold.\r\n\r\n> a quote of mine\r\n');
	expect(after).toMatch(/## Relationships[\s\S]*Friend: \[\[Sarah\]\]/);
	expect(after).not.toContain('storygrid-type');
	expect(linksByNameOnly(app, 'Saga/Codex/Characters/Villains/Vex.md')).toBe(true);
});

test('a date set on the Timeline goes into an event made by hand without touching its words', () => {
	const body = 'It rained.\n\n- first\n- second\n';
	const out = renderBody(applyFields(parseBody(body), [{ id: 'timeline-date', label: 'Date', type: 'storydate', value: '{"year":1200}' }], 'event'));
	expect(out).toContain(body.trim());
	expect(out).toContain('1200');
});

test('two notes of one name, one of them made by hand: no line is written by guess', async () => {
	const { app, text } = open({ ...SEED, 'Saga/Book One/Codex/Characters/Vex.md': sheet('character', 'Vex') });
	const owner = { path: 'Saga/Book One/Codex/Characters/Sarah.md', basename: 'Sarah', kind: 'character', gender: null, exists: true, projectRoot: 'Saga/Book One' } as const;
	await mirrorRelationChanges(app, [], owner, [], parseRelationLines('- Friend: [[Vex]]'));
	expect(text('Saga/Codex/Characters/Villains/Vex.md')).toBe(SEED['Saga/Codex/Characters/Villains/Vex.md']);
	expect(text('Saga/Book One/Codex/Characters/Vex.md')).not.toContain('Sarah');
});

test('an old copy of a Codex in some other folder is no Codex: nothing is drawn from it or written into it', () => {
	const { app } = open({
		'Solo/solo.storygrid': '{}', 'Solo/Codex/Characters/Ann.md': sheet('character', 'Ann'),
		'Solo/Old draft/Codex/Characters/Bo.md': 'old', 'Solo/Old draft/Codex/Events/Fire.md': 'old',
	});
	expect(collectTimelineData(app, 'Solo').undated).toEqual([]);
	const owner = { path: 'Solo/Codex/Characters/Ann.md', kind: 'character', gender: null, projectRoot: 'Solo' } as const;
	expect(mirrorTarget(app, [], owner, { label: 'Friend', target: 'Bo' }).file).toBeNull();
});

test('a note made by hand that seems deleted (a move on another device) leaves what other sheets say about it', async () => {
	const line = 'Friend: [[Vex]] (met at sea)';
	const sarah = 'Saga/Book One/Codex/Characters/Sarah.md';
	const v = open({
		...SEED, [sarah]: sheet('character', 'Sarah', { body: `## Relationships\n\n${line}\n` }),
		'Saga/Codex/Characters/Villains/Vex.md': '## Relationships\n\nFriend: [[Sarah]]\n',
	});
	const sync = new RelationSync({ app: v.app, settings: {}, saveSettingsQuiet: async () => {}, entityIndex: null } as unknown as ConstructorParameters<typeof RelationSync>[0]);
	const inner = sync as unknown as { seed(): Promise<void>; onDelete(f: TFile): void; processDeletes(): Promise<void> };
	const g = globalThis as { window?: unknown };
	g.window ??= { setTimeout: () => 0, clearTimeout: () => {} };
	await inner.seed();
	const vex = v.file('Saga/Codex/Characters/Villains/Vex.md');
	v.vault.files.delete(vex.path);
	inner.onDelete(vex);
	await inner.processDeletes();
	expect(v.text(sarah)).toContain(line);
});

test('a renamed project folder is not looked up note by note once everything was read again', async () => {
	const { app, file, refs, index } = open();
	const f = file('Saga/Book One/Codex/Characters/Sarah.md');
	await app.fileManager.renameFile(f, 'Saga/Book One/Codex/Characters/Sarah K.md');
	index.rebuild();
	refs.rebuild();
	const before = refs.buildMatchableEntities();
	refs.handleRename(f, 'Saga/Book One/Codex/Characters/Sarah.md');
	expect(refs.buildMatchableEntities()).toEqual(before);
});
