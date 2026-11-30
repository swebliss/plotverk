import { CharacterField } from '../grid-data';
import { buildEntityDocument } from './entity-doc';
import { emptyFieldsToKeep, parseEntityDocument, sheetFields } from './entity-parse';
import { mergeSheetSave } from './sheet-merge';
import { canConnectToBuiltIn, connectableBuiltIns, connectToBuiltIn, getKindSpec, groupFieldsIntoSections, instantiateFields } from './entity-kinds';

/**
 * Fields renamed before the link existed ("Papel" for Role) are plain fields
 * of the writer's own. "Connect to a built-in field" links one by hand: its
 * name and text stay, the empty English copy the reopen put back goes.
 */

/** A sheet renamed before the update, as it reopens: Papel in More, an empty English Role back in Identity. */
function oldRenamedSheet(): CharacterField[] {
	const fields = instantiateFields(getKindSpec('character').defaultFields, 'Ana');
	fields.push({ id: 'papel', label: 'Papel', value: 'Protagonista', type: 'text' });
	return fields;
}

const papelOf = (fields: CharacterField[]) => fields.find((f) => f.label === 'Papel')!;

describe('Connect to a built-in field', () => {
	it('is offered on the writer’s own fields only', () => {
		const fields = oldRenamedSheet();
		expect(canConnectToBuiltIn('character', papelOf(fields))).toBe(true);
		expect(canConnectToBuiltIn('character', fields.find((f) => f.label === 'Role')!)).toBe(false);
		expect(canConnectToBuiltIn('character', { id: 'x', label: 'Função', value: '', type: 'text', builtIn: 'Role' })).toBe(false);
		expect(canConnectToBuiltIn('character', { id: 'p', label: 'Retrato', value: 'a.png', type: 'image' })).toBe(false);
	});

	it('lists built-in fields that are free or only an empty copy — never the name, never a filled one, never a linked one', () => {
		const fields = oldRenamedSheet();
		fields.find((f) => f.label === 'Age')!.value = '30';
		fields.push({ id: 'g', label: 'Gênero', value: 'Female', type: 'text', builtIn: 'Gender' });
		const offered = connectableBuiltIns('character', papelOf(fields), fields);
		expect(offered).toContain('Role');
		expect(offered).not.toContain('Age');
		expect(offered).not.toContain('Gender');
		expect(offered).not.toContain('Full Name');
		expect(offered).not.toContain('Portrait');
	});

	it('connecting keeps the writer’s name and words, removes the empty copy and takes its place', () => {
		const fields = oldRenamedSheet();
		const roleIndex = fields.findIndex((f) => f.label === 'Role');
		const next = connectToBuiltIn('character', papelOf(fields), 'Role', fields);
		expect(next.some((f) => f.label === 'Role')).toBe(false);
		expect(next[roleIndex]).toMatchObject({ label: 'Papel', value: 'Protagonista', builtIn: 'Role' });
		expect(next).toHaveLength(fields.length - 1);
		expect(groupFieldsIntoSections('character', next)[0].fields.map((f) => f.label)).toContain('Papel');
	});

	it('offers only built-in fields of the same type, so the field never changes type', () => {
		const fields = oldRenamedSheet();
		const offered = connectableBuiltIns('character', papelOf(fields), fields);
		expect(offered).not.toContain('Backstory');
		expect(offered).not.toContain('Gender');
		const long: CharacterField = { id: 'h', label: 'História', value: 'By the sea.', type: 'textarea' };
		fields.push(long);
		expect(connectableBuiltIns('character', long, fields)).toContain('Backstory');
		expect(connectableBuiltIns('character', long, fields)).not.toContain('Role');
	});

	it('a linked field keeps its own type on reopen', () => {
		const fields = oldRenamedSheet();
		const papel = papelOf(fields);
		papel.builtIn = 'Backstory';
		const doc = buildEntityDocument('character', 'Ana', fields, 'sg_t', undefined, emptyFieldsToKeep('character', fields));
		const reopened = sheetFields('character', parseEntityDocument(doc, 'Ana'));
		expect(reopened.find((f) => f.label === 'Papel')).toMatchObject({ type: 'text', builtIn: 'Backstory' });
	});

	it('a removed empty copy filled elsewhere meanwhile is kept by the save', () => {
		const fields = oldRenamedSheet();
		const open = fields.map((f) => ({ id: f.id, label: f.label, type: f.type, value: f.value }));
		const disk = fields.map((f) => (f.label === 'Role' ? { ...f, value: 'Mentor' } : { ...f }));
		const mine = connectToBuiltIn('character', papelOf(fields), 'Role', fields);
		const merged = mergeSheetSave(
			{ name: 'Ana', aliases: [], fields: open },
			{ name: 'Ana', aliases: [], fields: disk },
			{ name: 'Ana', aliases: [], fields: mine },
		);
		expect(merged.fields.find((f) => f.label === 'Role')?.value).toBe('Mentor');
		expect(merged.fields.find((f) => f.label === 'Papel')).toMatchObject({ value: 'Protagonista', builtIn: 'Role' });
	});

	it('never removes a copy that holds text', () => {
		const fields = oldRenamedSheet();
		fields.find((f) => f.label === 'Role')!.value = 'Mentor';
		expect(() => connectToBuiltIn('character', papelOf(fields), 'Role', fields)).toThrow();
		expect(fields.find((f) => f.label === 'Role')!.value).toBe('Mentor');
	});

	it('after save and reopen: linked, in its place, no English copy', () => {
		const fields = oldRenamedSheet();
		const linked = connectToBuiltIn('character', papelOf(fields), 'Role', fields);
		const doc = buildEntityDocument('character', 'Ana', linked, 'sg_c', undefined, emptyFieldsToKeep('character', linked));
		const reopened = sheetFields('character', parseEntityDocument(doc, 'Ana'));
		expect(reopened.filter((f) => f.label === 'Role')).toHaveLength(0);
		expect(reopened.find((f) => f.label === 'Papel')).toMatchObject({ builtIn: 'Role', value: 'Protagonista' });
		expect(groupFieldsIntoSections('character', reopened)[0].fields.map((f) => f.label)).toContain('Papel');
	});
});
