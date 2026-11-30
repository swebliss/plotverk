import { CharacterField } from '../grid-data';
import { buildEntityDocument } from './entity-doc';
import { applyFieldOrder, emptyFieldsToKeep, fieldOrderToStore, mergeWithSpecDefaults, parseEntityDocument, sheetFields } from './entity-parse';
import { getKindSpec, groupFieldsIntoSections, instantiateFields, renameField } from './entity-kinds';
import { FIELD_ORDER_KEY } from './field-types';
import { createEntitySheet, syncFieldOrder } from './entity-write';
import type { App, TFile } from 'obsidian';

/**
 * GitHub issue 4, second half: fields and groups moved around in the sheet
 * editor came back in another order after reopening. The sheet now remembers
 * the writer's order — but only when a reopen would not give it anyway, so a
 * sheet nobody rearranged is saved exactly as before.
 */

const labelsOf = (fields: CharacterField[]) => fields.filter((f) => f.type !== 'image').map((f) => f.label);

function character(): CharacterField[] {
	return instantiateFields(getKindSpec('character').defaultFields, 'Ana');
}

function docOf(fields: CharacterField[]): string {
	return buildEntityDocument('character', 'Ana', fields, 'sg_order', undefined, emptyFieldsToKeep('character', fields));
}

/** What the save writes after the sheet itself: the order key, the way Obsidian writes a list. */
function withOrder(doc: string, order: string[] | null): string {
	if (!order) return doc;
	const lines = order.map((l) => `  - ${JSON.stringify(l)}`).join('\n');
	return doc.replace(/^---\n/, `---\n${FIELD_ORDER_KEY}:\n${lines}\n`);
}

/** Save (sheet, then the order step) and reopen. */
function saveAndReopen(fields: CharacterField[]): CharacterField[] {
	const doc = docOf(fields);
	const saved = withOrder(doc, fieldOrderToStore(doc, 'Ana', 'character', fields));
	return sheetFields('character', parseEntityDocument(saved, 'Ana'));
}

describe('the sheet remembers the writer’s field order', () => {
	it('a group mixing one-line and long fields keeps its order', () => {
		const fields = character();
		fields.push(
			{ id: 'a', label: 'Origem', type: 'textarea', value: 'Long text first.', category: 'Magia' },
			{ id: 'b', label: 'Nível', type: 'text', value: 'Alto', category: 'Magia' },
			{ id: 'c', label: 'Custo', type: 'textarea', value: 'Blood.', category: 'Magia' },
			{ id: 'd', label: 'Lar', type: 'textarea', value: 'Porto.', category: 'Mundo' },
			{ id: 'e', label: 'Língua', type: 'text', value: 'Galego', category: 'Mundo' },
		);
		const after = saveAndReopen(fields);
		expect(labelsOf(after)).toEqual(labelsOf(fields));
		const groups = groupFieldsIntoSections('character', after).slice(-2);
		expect(groups.map((g) => [g.title, g.fields.map((f) => f.label)])).toEqual([
			['Magia', ['Origem', 'Nível', 'Custo']],
			['Mundo', ['Lar', 'Língua']],
		]);
	});

	it('a built-in field moved up stays where the writer put it', () => {
		const fields = character();
		for (const f of fields) if (f.type === 'text' && !f.value) f.value = 'x';
		const want = fields.findIndex((f) => f.label === 'Want');
		const fear = fields.findIndex((f) => f.label === 'Fear');
		[fields[want], fields[fear]] = [fields[fear], fields[want]];
		const after = saveAndReopen(fields);
		expect(labelsOf(after)).toEqual(labelsOf(fields));
		expect(groupFieldsIntoSections('character', after)[1].fields[0].label).toBe('Fear');
	});

	it('moved, renamed and empty fields together', () => {
		const fields = character();
		const role = fields.find((f) => f.label === 'Role')!;
		renameField('character', role, 'Papel');
		const age = fields.findIndex((f) => f.label === 'Age');
		const gender = fields.findIndex((f) => f.label === 'Gender');
		[fields[age], fields[gender]] = [fields[gender], fields[age]];
		fields.push({ id: 'z', label: 'Segredo', type: 'textarea', value: '', category: 'Extra' });
		fields.push({ id: 'y', label: 'Arma', type: 'text', value: 'Espada', category: 'Extra' });
		const after = saveAndReopen(fields);
		expect(labelsOf(after)).toEqual(labelsOf(fields));
		expect(after.some((f) => f.label === 'Role')).toBe(false);
	});

	it('an untouched sheet needs no order (written exactly as before)', () => {
		const fields = character();
		fields.find((f) => f.label === 'Role')!.value = 'Mentor';
		expect(fieldOrderToStore(docOf(fields), 'Ana', 'character', fields)).toBeNull();
	});

	it('an old sheet saved without changes gets no order, even with its own fields', () => {
		// A sheet as an older Plotverk wrote it: a custom long field before a custom
		// one-line field. Reopened, the one-line field comes first — and saving
		// that unchanged must not add anything to the sheet.
		const old = character();
		old.push(
			{ id: 'a', label: 'Origem', type: 'textarea', value: 'Long.', category: 'Magia' },
			{ id: 'b', label: 'Nível', type: 'text', value: 'Alto', category: 'Magia' },
		);
		const doc = docOf(old);
		const opened = sheetFields('character', parseEntityDocument(doc, 'Ana'));
		expect(fieldOrderToStore(doc, 'Ana', 'character', opened)).toBeNull();
	});

	it('the order is never a field and never cleaned up by the sheet save', () => {
		const fields = character();
		fields.push({ id: 'a', label: 'Origem', type: 'textarea', value: 'Long.' }, { id: 'b', label: 'Nível', type: 'text', value: 'Alto' });
		const doc = docOf(fields);
		const order = fieldOrderToStore(doc, 'Ana', 'character', fields);
		expect(order).not.toBeNull();
		const parsed = parseEntityDocument(withOrder(doc, order), 'Ana');
		expect(parsed.fieldOrder).toEqual(order);
		expect(parsed.fields.some((f) => /order/i.test(f.label))).toBe(false);
		expect(parsed.ownedKeys).not.toContain(FIELD_ORDER_KEY);
	});

	it('reads the flow form too, and a stored order that already matches is dropped', () => {
		const fields = character();
		fields.push({ id: 'a', label: 'Origem, a casa', type: 'textarea', value: 'Long.' }, { id: 'b', label: 'Nível', type: 'text', value: 'Alto' });
		const doc = docOf(fields);
		const order = fieldOrderToStore(doc, 'Ana', 'character', fields)!;
		const flow = doc.replace(/^---\n/, `---\n${FIELD_ORDER_KEY}: [${order.map((l) => JSON.stringify(l)).join(', ')}]\n`);
		const parsed = parseEntityDocument(flow, 'Ana');
		expect(parsed.fieldOrder).toEqual(order);
		expect(labelsOf(sheetFields('character', parsed))).toEqual(labelsOf(fields));
		// Moved back to the order a reopen gives anyway: nothing to remember.
		const natural = mergeWithSpecDefaults('character', parsed.fields, parsed.cleanSlate);
		expect(fieldOrderToStore(flow, 'Ana', 'character', natural)).toBeNull();
	});
});

describe('the order step after a save (syncFieldOrder)', () => {
	function fakeApp(content: string, fm: Record<string, unknown>) {
		let writes = 0;
		const app = {
			vault: { read: async () => content },
			fileManager: { processFrontMatter: async (_f: unknown, fn: (fm: Record<string, unknown>) => void) => { writes++; fn(fm); } },
		} as unknown as App;
		return { app, writes: () => writes };
	}
	const file = { basename: 'Ana', path: 'C/Ana.md' } as unknown as TFile;

	it('stores the order when the sheet needs it', async () => {
		const fields = character();
		fields.push({ id: 'a', label: 'Origem', type: 'textarea', value: 'Long.' }, { id: 'b', label: 'Nível', type: 'text', value: 'Alto' });
		const fm: Record<string, unknown> = {};
		const fake = fakeApp(docOf(fields), fm);
		await syncFieldOrder(fake.app, file, 'character', fields);
		expect(fake.writes()).toBe(1);
		expect(fm[FIELD_ORDER_KEY]).toEqual(labelsOf(fields));
	});

	it('writes nothing for a sheet that needs no order', async () => {
		const fields = character();
		const fake = fakeApp(docOf(fields), {});
		await syncFieldOrder(fake.app, file, 'character', fields);
		expect(fake.writes()).toBe(0);
	});

	it('removes a stored order that is no longer needed, and leaves a right one alone', async () => {
		const fields = character();
		const stale = withOrder(docOf(fields), ['Notes', 'Role']);
		const fm: Record<string, unknown> = { [FIELD_ORDER_KEY]: ['Notes', 'Role'] };
		const fake = fakeApp(stale, fm);
		await syncFieldOrder(fake.app, file, 'character', fields);
		expect(fake.writes()).toBe(1);
		expect(FIELD_ORDER_KEY in fm).toBe(false);

		const moved = character();
		moved.push({ id: 'a', label: 'Origem', type: 'textarea', value: 'Long.' }, { id: 'b', label: 'Nível', type: 'text', value: 'Alto' });
		const right = withOrder(docOf(moved), labelsOf(moved));
		const again = fakeApp(right, {});
		await syncFieldOrder(again.app, file, 'character', moved);
		expect(again.writes()).toBe(0);
	});

	it('a new sheet arranged by the writer stores its order; a plain new sheet is not read back', async () => {
		const plain = character();
		let reads = 0;
		const fm: Record<string, unknown> = {};
		const app = {
			vault: { create: async () => file, read: async () => { reads++; return ''; } },
			fileManager: { processFrontMatter: async (_f: unknown, fn: (fm: Record<string, unknown>) => void) => fn(fm) },
		} as unknown as App;
		await createEntitySheet(app, 'C/Ana.md', 'character', 'Ana', plain);
		expect(reads).toBe(0);
		expect(FIELD_ORDER_KEY in fm).toBe(false);

		const arranged = character();
		arranged.push({ id: 'a', label: 'Origem', type: 'textarea', value: 'Long.' }, { id: 'b', label: 'Nível', type: 'text', value: 'Alto' });
		const fm2: Record<string, unknown> = {};
		const app2 = {
			vault: { create: async () => file, read: async () => docOf(arranged) },
			fileManager: { processFrontMatter: async (_f: unknown, fn: (fm: Record<string, unknown>) => void) => fn(fm2) },
		} as unknown as App;
		await createEntitySheet(app2, 'C/Ana.md', 'character', 'Ana', arranged);
		expect(fm2[FIELD_ORDER_KEY]).toEqual(labelsOf(arranged));
	});
});

describe('applyFieldOrder', () => {
	const f = (label: string, type: CharacterField['type'] = 'text'): CharacterField => ({ id: label, label, value: '', type });

	it('puts listed fields in order and leaves the rest in their places', () => {
		const fields = [f('A'), f('Portrait', 'image'), f('B'), f('New'), f('C')];
		expect(applyFieldOrder(fields, ['C', 'A', 'B']).map((x) => x.label)).toEqual(['C', 'Portrait', 'A', 'New', 'B']);
	});

	it('ignores names no longer on the sheet and handles no order', () => {
		const fields = [f('A'), f('B')];
		expect(applyFieldOrder(fields, ['Gone', 'B', 'A']).map((x) => x.label)).toEqual(['B', 'A']);
		expect(applyFieldOrder(fields, null)).toBe(fields);
	});

	it('matches repeated names one by one', () => {
		const fields = [{ ...f('A'), id: '1' }, f('B'), { ...f('A'), id: '2' }];
		expect(applyFieldOrder(fields, ['A', 'A', 'B']).map((x) => x.id)).toEqual(['1', '2', 'B']);
	});
});
