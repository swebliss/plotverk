import { CharacterField } from '../grid-data';
import { buildEntityDocument } from './entity-doc';
import { builtInFrontmatterValue, emptyFieldsToKeep, mergeWithSpecDefaults, parseEntityDocument } from './entity-parse';
import { builtInLabelOf, getKindSpec, groupFieldsIntoSections, instantiateFields, renameField } from './entity-kinds';
import { genderFromFields } from '../utils/relation-mirror';
import { editRelationshipsField } from './entity-write';
import { lifeFactsFromFields } from '../utils/story-tree';
import { freeFieldLabel } from './field-labels';

/**
 * GitHub issue 4: a writer translating their sheet renamed the built-in
 * character fields (Role → Papel). The renamed fields left their place for a
 * "More" group, and reopening the sheet brought back empty English copies.
 * A renamed built-in field now remembers the field it came from.
 */

function character(): CharacterField[] {
	return instantiateFields(getKindSpec('character').defaultFields, 'Ana');
}

function rename(fields: CharacterField[], from: string, to: string, value?: string): CharacterField {
	const f = fields.find((x) => x.label === from)!;
	renameField('character', f, to);
	if (value !== undefined) f.value = value;
	return f;
}

function reopen(fields: CharacterField[]): CharacterField[] {
	const doc = buildEntityDocument('character', 'Ana', fields, 'sg_issue4', undefined, emptyFieldsToKeep('character', fields));
	const parsed = parseEntityDocument(doc, 'Ana');
	return mergeWithSpecDefaults('character', parsed.fields, parsed.cleanSlate);
}

const sectionOf = (fields: CharacterField[], label: string) =>
	groupFieldsIntoSections('character', fields).find((s) => s.fields.some((f) => f.label === label))?.title;

describe('renaming a built-in field keeps its link', () => {
	it('remembers the field it came from, and forgets it when renamed back', () => {
		const fields = character();
		const role = rename(fields, 'Role', 'Papel');
		expect(role.builtIn).toBe('Role');
		expect(builtInLabelOf(role)).toBe('Role');
		renameField('character', role, 'Função');
		expect(role.builtIn).toBe('Role');
		renameField('character', role, 'Role');
		expect(role.builtIn).toBeUndefined();
	});

	it('a field the writer made themselves gets no link', () => {
		const fields = character();
		const mine: CharacterField = { id: 'm', label: 'Magia', value: '', type: 'text' };
		fields.push(mine);
		renameField('character', mine, 'Feitiço');
		expect(mine.builtIn).toBeUndefined();
	});

	it('renamed fields stay in their own section in the editor', () => {
		const fields = character();
		rename(fields, 'Role', 'Papel', 'Protagonista');
		rename(fields, 'Age', 'Idade', '30');
		rename(fields, 'Gender', 'Gênero', 'Female');
		rename(fields, 'Want', 'Desejo', 'Freedom');
		rename(fields, 'Backstory', 'História', 'Grew up by the sea.');
		expect(sectionOf(fields, 'Papel')).toBe('Identity');
		expect(sectionOf(fields, 'Idade')).toBe('Identity');
		expect(sectionOf(fields, 'Gênero')).toBe('Identity');
		expect(sectionOf(fields, 'Desejo')).toBe('Inner Life');
		expect(sectionOf(fields, 'História')).toBe('Story');
		expect(groupFieldsIntoSections('character', fields).some((s) => s.title === 'More')).toBe(false);
	});

	it('after save and reopen: same place, link kept, no empty English copy', () => {
		const fields = character();
		rename(fields, 'Role', 'Papel', 'Protagonista');
		rename(fields, 'Age', 'Idade', '30');
		rename(fields, 'Gender', 'Gênero', 'Female');
		rename(fields, 'Want', 'Desejo', 'Freedom');
		rename(fields, 'Backstory', 'História', 'Grew up by the sea.');
		const before = fields.filter((f) => f.type !== 'image').map((f) => f.label);

		const after = reopen(fields);
		expect(after.filter((f) => f.type !== 'image').map((f) => f.label)).toEqual(before);
		for (const english of ['Role', 'Age', 'Gender', 'Want', 'Backstory']) {
			expect(after.some((f) => f.label === english)).toBe(false);
		}
		expect(after.find((f) => f.label === 'Papel')).toMatchObject({ builtIn: 'Role', value: 'Protagonista' });
		expect(after.find((f) => f.label === 'Gênero')).toMatchObject({ builtIn: 'Gender', value: 'Female', type: 'select' });
		expect(after.find((f) => f.label === 'História')).toMatchObject({ builtIn: 'Backstory', type: 'textarea' });
		expect(groupFieldsIntoSections('character', after).some((s) => s.title === 'More')).toBe(false);
	});

	it('a renamed field left empty stays, and no English copy comes back', () => {
		const fields = character();
		rename(fields, 'Role', 'Papel');
		const after = reopen(fields);
		expect(after.filter((f) => f.label === 'Papel')).toHaveLength(1);
		expect(after.find((f) => f.label === 'Papel')!.builtIn).toBe('Role');
		expect(after.some((f) => f.label === 'Role')).toBe(false);
		expect(sectionOf(after, 'Papel')).toBe('Identity');
	});

	it('survives a second save and reopen', () => {
		const fields = character();
		rename(fields, 'Role', 'Papel', 'Mentor');
		const twice = reopen(reopen(fields));
		expect(twice.filter((f) => builtInLabelOf(f) === 'Role')).toEqual([expect.objectContaining({ label: 'Papel', value: 'Mentor' })]);
	});

	it('a renamed Gender still decides the relationship words', () => {
		const fields = character();
		rename(fields, 'Gender', 'Gênero', 'Female');
		expect(genderFromFields(fields)).toBe('female');
		expect(genderFromFields(reopen(fields))).toBe('female');
	});

	it('a field renamed back to its own name writes no link', () => {
		const fields = character();
		const role = rename(fields, 'Role', 'Papel', 'Mentor');
		renameField('character', role, 'Role');
		const doc = buildEntityDocument('character', 'Ana', fields, 'sg_x');
		expect(doc).not.toContain('builtIn');
	});

	it('readers of the raw properties find a renamed field (Timeline lifespans, Codex card)', () => {
		const schema = JSON.stringify([
			{ label: 'Nascimento', type: 'storydate', builtIn: 'Born' },
			{ label: 'Papel', type: 'text', builtIn: 'Role' },
		]);
		const fm = { 'storygrid-type': 'character', nascimento: '1201-03-04', papel: 'Mentor', 'storygrid-schema': schema };
		expect(builtInFrontmatterValue(fm, 'Born')).toBe('1201-03-04');
		expect(builtInFrontmatterValue(fm, 'Role')).toBe('Mentor');
		expect(builtInFrontmatterValue(fm, 'Died')).toBeUndefined();
		expect(builtInFrontmatterValue({ born: '1200' }, 'Born')).toBe('1200');
	});

	it('a renamed suggested field keeps its link too', () => {
		const spec = getKindSpec('character');
		const suggested = spec.suggestedFields?.[0];
		if (!suggested) return;
		const f: CharacterField = { id: 's', label: suggested.label, value: '', type: suggested.type };
		renameField('character', f, 'Outro nome');
		expect(f.builtIn).toBe(suggested.label);
	});

	it('renamed onto another built-in’s free name, the field becomes that field (no empty copies pile up)', () => {
		const fields = character().filter((f) => f.label !== 'Age');
		const role = rename(fields, 'Role', 'Age', 'Mentor');
		expect(role.builtIn).toBeUndefined();
		let sheet = fields;
		for (let i = 0; i < 3; i++) sheet = reopen(sheet);
		expect(sheet.filter((f) => /^Age/.test(f.label)).map((f) => f.label)).toEqual(['Age']);
	});

	it('a built-in matched only by capitals keeps its link when renamed', () => {
		const fields = character();
		const appearance = fields.find((f) => f.label === 'Appearance')!;
		appearance.label = 'appearance';
		renameField('character', appearance, 'Aparência', fields);
		expect(appearance.builtIn).toBe('Appearance');
	});

	it('only one field claims a built-in', () => {
		const fields = character();
		const role = fields.find((f) => f.label === 'Role')!;
		renameField('character', role, 'Papel', fields);
		const mine: CharacterField = { id: 'm', label: 'Role', value: '', type: 'text' };
		fields.push(mine);
		renameField('character', mine, 'Função', fields);
		expect(role.builtIn).toBe('Role');
		expect(mine.builtIn).toBeUndefined();
	});

	it('a renamed Relationships field still takes the mirrored lines (no English copy)', () => {
		const fields = character();
		rename(fields, 'Relationships', 'Relações', 'Sister: [[Bea]]');
		const doc = buildEntityDocument('character', 'Ana', fields, 'sg_r');
		const edit = editRelationshipsField(doc, 'Ana', (v) => `${v}\nBrother: [[Cid]]`);
		expect(edit).not.toBeNull();
		expect(edit!.content).toContain('## Relações');
		expect(edit!.content).not.toContain('## Relationships');
	});

	it('a renamed Born still gives the Story Tree its year', () => {
		const fields = character();
		fields.push({ id: 'born', label: 'Born', value: '', type: 'storydate' });
		rename(fields, 'Born', 'Nascimento', '1130');
		expect(fields.find((f) => f.label === 'Nascimento')!.builtIn).toBe('Born');
		expect(lifeFactsFromFields(fields).born).toBe(1130);
	});

	it('renamed to a suggested field’s name, the link stays (nothing puts that field back)', () => {
		const fields = character();
		const role = rename(fields, 'Role', 'Occupation', 'Mentor');
		expect(role.builtIn).toBe('Role');
		const rel = rename(fields, 'Relationships', 'Family', 'Sister: [[Bea]]');
		expect(rel.builtIn).toBe('Relationships');
		const after = reopen(fields);
		expect(after.some((f) => f.label === 'Role' || f.label === 'Relationships')).toBe(false);
		renameField('character', role, 'Papel', fields);
		renameField('character', role, 'Role', fields);
		expect(role.builtIn).toBeUndefined();
	});

	it('a field named "Birth Year" counts as born, whatever it was renamed from', () => {
		const fields = character();
		rename(fields, 'Age', 'Birth Year', '1130');
		expect(lifeFactsFromFields(fields)).toEqual(expect.objectContaining({ born: 1130 }));
		expect(lifeFactsFromFields(fields).age).toBeUndefined();
	});

	it('a new field cannot take the name of a built-in another field stands for', () => {
		const fields = character();
		rename(fields, 'Role', 'Papel');
		expect(freeFieldLabel('Role', fields)).toBe('Role 2');
		expect(freeFieldLabel('Role', fields, fields.find((f) => f.label === 'Papel'))).toBe('Role');
	});

	it('a sheet nobody renamed is written exactly as before (no link anywhere)', () => {
		const fields = character();
		fields.find((f) => f.label === 'Role')!.value = 'Mentor';
		fields.push({ id: 'c', label: 'Magia', value: 'Fire', type: 'text', category: 'Powers' });
		const doc = buildEntityDocument('character', 'Ana', fields, 'sg_x');
		expect(doc).not.toContain('builtIn');
		const after = reopen(fields);
		expect(after.every((f) => f.builtIn === undefined)).toBe(true);
	});
});
