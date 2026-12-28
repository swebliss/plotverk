import { mirrorRelationChanges, RelationSync } from './relation-sync';
import { seriesVault, sheet } from './test/series-vault';
import { TFile } from 'obsidian';

const SARAH = 'Saga/Codex/Characters/Sarah.md';
const OLD = 'Saga/One/Codex/Characters/Gary.md';
const NEW = 'Saga/Codex/Characters/Gary.md';
const LINE = 'Child: [[Gary]] (intensity 8)';
const gary = sheet('character', 'Gary', { body: '## Relationships\n\nParent: [[Sarah]]\n' });

/** Gary's sheet moved on another device: here it arrives as a delete and a new file. */
async function world() {
	const v = seriesVault({ [SARAH]: sheet('character', 'Sarah', { body: `## Relationships\n\n${LINE}\n` }), [OLD]: gary, 'Saga/Saga.storygrid': '{}' });
	const settings = { customRelationshipTypes: [] };
	const sync = new RelationSync({ app: v.app, settings, saveSettingsQuiet: async () => {}, entityIndex: null } as unknown as ConstructorParameters<typeof RelationSync>[0]);
	const inner = sync as unknown as {
		seed(): Promise<void>; onDelete(f: TFile): void; processDeletes(): Promise<void>; created: Set<string>;
		onChanged(f: TFile, data: string, cache: unknown): void;
	};
	(globalThis as { window?: unknown }).window ??= { setTimeout: () => 0, clearTimeout: () => {} };
	jest.spyOn(globalThis, 'setTimeout').mockImplementation((() => 0) as unknown as typeof setTimeout);
	await inner.seed();
	const remove = () => { const f = v.file(OLD); v.vault.files.delete(OLD); inner.onDelete(f); };
	const arrive = async () => {
		v.vault.seed(NEW, gary);
		inner.created.add(NEW);
		const f = v.file(NEW);
		inner.onChanged(f, gary, v.app.metadataCache.getFileCache(f));
		for (let i = 0; i < 50; i++) await Promise.resolve();
	};
	return { ...v, inner, remove, arrive };
}
afterEach(() => jest.restoreAllMocks());

test('the new file is there before the delete is handled: nothing is taken off', async () => {
	const w = await world();
	w.remove();
	await w.arrive();
	await w.inner.processDeletes();
	expect(w.text(SARAH)).toContain(LINE);
});

test('the delete is handled first: the line comes back word for word with the new file', async () => {
	const w = await world();
	w.remove();
	await w.inner.processDeletes();
	expect(w.text(SARAH)).not.toContain('Gary');
	await w.arrive();
	expect(w.text(SARAH)).toContain(LINE);
});

test('a rank an earlier version wrote on a town goes when its line goes, and stays while the line stays', async () => {
	const ann = 'Solo/Codex/Characters/Ann.md', town = 'Solo/Codex/Places/Riverton.md';
	const v = seriesVault({ 'Solo/Solo.storygrid': '{}', [ann]: sheet('character', 'Ann'), [town]: sheet('location', 'Riverton', { body: '## Relationships\n\nMember: [[Ann]]\n' }) });
	const owner = { path: ann, basename: 'Ann', kind: 'character', projectRoot: 'Solo', exists: true } as unknown as Parameters<typeof mirrorRelationChanges>[2];
	const leader = { label: 'Leader', target: 'Riverton' } as Parameters<typeof mirrorRelationChanges>[3][number];
	await mirrorRelationChanges(v.app, [], owner, [leader], [leader]);
	expect(v.text(town)).toContain('Member: [[Ann]]');
	await mirrorRelationChanges(v.app, [], owner, [leader], []);
	expect(v.text(town)).not.toContain('Ann');
	await mirrorRelationChanges(v.app, [], owner, [], [leader]);
	expect(v.text(town)).not.toContain('Ann');
});
