import {
	SCENES_COLUMN,
	TableSheet,
	allColumns,
	cellRaw,
	cycleSort,
	defaultTableColumns,
	formatCell,
	moveColumnBy,
	moveColumnTo,
	shownColumns,
	sortNumber,
	sortRows,
	tableColumnGroups,
	toggleColumn,
	MIN_COLUMN_WIDTH,
	MAX_COLUMN_WIDTH,
	clampColumnWidth,
	columnTracks,
	fitColumnWidth,
} from './codex-table';

const ids = (cols: Array<{ id: string }>) => cols.map((c) => c.id);
const schema = (entries: unknown[]) => JSON.stringify(entries);

describe('which columns a kind offers', () => {
	it('groups character fields by the sheet sections, Scenes under Story', () => {
		const groups = tableColumnGroups('character', []);
		expect(groups.map((g) => g.title || g.type)).toEqual(['Identity', 'Inner Life', 'Story']);
		expect(ids(groups[0].columns)).toEqual(['b:Role', 'b:Age', 'b:Gender', 'b:One-Line Essence']);
		expect(ids(groups[1].columns)).toEqual(['b:Want', 'b:Need', 'b:Flaw', 'b:Strength', 'b:Fear']);
		expect(ids(groups[2].columns)).toEqual([SCENES_COLUMN]);
	});

	it('never offers the name, pictures or long text boxes', () => {
		const all = ids(allColumns(tableColumnGroups('character', [])));
		for (const id of ['b:Full Name', 'b:Portrait', 'b:Backstory', 'b:Appearance', 'b:Notes']) expect(all).not.toContain(id);
	});

	it('Age and Scenes sort as numbers, Role as text', () => {
		const all = allColumns(tableColumnGroups('character', []));
		expect(all.find((c) => c.id === 'b:Age')?.numeric).toBe(true);
		expect(all.find((c) => c.id === SCENES_COLUMN)?.numeric).toBe(true);
		expect(all.find((c) => c.id === 'b:Role')?.numeric).toBe(false);
	});

	it('offers a suggested field only once a sheet holds it', () => {
		expect(ids(allColumns(tableColumnGroups('character', [])))).not.toContain('b:Occupation');
		const sheets: TableSheet[] = [{ frontmatter: { 'storygrid-type': 'character', occupation: 'Diver' } }];
		const groups = tableColumnGroups('character', sheets);
		const more = groups.find((g) => g.type === 'more');
		expect(more && ids(more.columns)).toEqual(['b:Occupation']);
	});

	it('lists the writer’s own one-line fields under their own names', () => {
		const sheets: TableSheet[] = [
			{ frontmatter: { 'storygrid-type': 'character', 'eye-colour': 'Grey', 'boat-name': 'Gull' } },
			{ frontmatter: { 'storygrid-type': 'character', 'eye-colour': 'Brown', 'storygrid-schema': schema([{ label: 'Lucky Number', type: 'number' }]), 'lucky-number': 7 } },
		];
		const own = tableColumnGroups('character', sheets).find((g) => g.type === 'own');
		expect(own?.columns).toEqual([
			{ id: 'o:eye colour', label: 'Eye Colour', numeric: false },
			{ id: 'o:boat name', label: 'Boat Name', numeric: false },
			{ id: 'o:lucky number', label: 'Lucky Number', numeric: true },
		]);
	});

	it('leaves out the writer’s long text, Obsidian’s own keys and Plotverk’s bookkeeping', () => {
		const sheets: TableSheet[] = [{
			frontmatter: {
				'storygrid-type': 'character', 'storygrid-id': 'x', tags: ['a'], aliases: ['b'], cssclasses: ['c'],
				'old-wounds': 'Line one\nLine two',
				diary: 'One line that is its own section',
				'storygrid-schema': schema([{ label: 'Packing List', type: 'list' }]), 'packing-list': 'rope',
				Weird_Key: 'kept as the writer’s own property',
			},
			headings: ['Diary'],
		}];
		expect(tableColumnGroups('character', sheets).find((g) => g.type === 'own')).toBeUndefined();
	});

	it('leaves out Obsidian properties, hashed keys and one-line long text with punctuation', () => {
		const sheets: TableSheet[] = [{
			frontmatter: {
				created: '2024-01-01', publish: true, count: 3, flag: 'yes',
				'field-1b1sa9e': '主人公', 'field-tags': 'x',
				'what-they-fear-most': 'Deep water',
				mood: 'Calm',
			},
			headings: ['What they fear most?'],
		}];
		const own = tableColumnGroups('character', sheets).find((g) => g.type === 'own');
		expect(own && ids(own.columns)).toEqual(['o:mood']);
	});

	it('an own column never shows another field’s renamed built-in value', () => {
		const fm = { job: 'Diver', 'storygrid-schema': schema([{ label: 'Job', type: 'text', builtIn: 'Role' }]) };
		expect(cellRaw({ id: 'o:job', label: 'Job', numeric: false }, fm)).toBeUndefined();
	});

	it('names a renamed built-in column the way most sheets call it, and keeps it in its place', () => {
		const renamed = (v: string) => ({ frontmatter: { papel: v, 'storygrid-schema': schema([{ label: 'Papel', type: 'text', builtIn: 'Role' }]) } });
		const groups = tableColumnGroups('character', [renamed('Hero'), renamed('Foil'), { frontmatter: { role: 'Mentor' } }]);
		const role = groups[0].columns[0];
		expect(role).toEqual({ id: 'b:Role', label: 'Papel', numeric: false });
		expect(groups.find((g) => g.type === 'own')).toBeUndefined();
	});

	it('keeps the built-in name on a tie', () => {
		const groups = tableColumnGroups('character', [
			{ frontmatter: { papel: 'Hero', 'storygrid-schema': schema([{ label: 'Papel', type: 'text', builtIn: 'Role' }]) } },
			{ frontmatter: { role: 'Mentor' } },
		]);
		expect(groups[0].columns[0].label).toBe('Role');
	});

	it('places has no Scenes column and no name column', () => {
		const all = ids(allColumns(tableColumnGroups('location', [])));
		expect(all).not.toContain(SCENES_COLUMN);
		expect(all).not.toContain('b:Name');
		expect(all.slice(0, 4)).toEqual(['b:Type', 'b:In One Sentence', 'b:Atmosphere', 'b:Significance']);
	});
});

describe('the usual columns', () => {
	it('characters: Role, Age, Gender, Want, Need, Scenes', () => {
		expect(defaultTableColumns('character', tableColumnGroups('character', []))).toEqual(['b:Role', 'b:Age', 'b:Gender', 'b:Want', 'b:Need', SCENES_COLUMN]);
	});

	it('other kinds: their first five short fields', () => {
		const cols = defaultTableColumns('faction', tableColumnGroups('faction', []));
		expect(cols.length).toBeLessThanOrEqual(5);
		expect(cols.length).toBeGreaterThan(0);
		expect(cols.every((id) => id.startsWith('b:'))).toBe(true);
	});

	it('the saved choice wins, in its order; gone columns drop out', () => {
		const groups = tableColumnGroups('character', []);
		expect(ids(shownColumns('character', groups, ['b:Need', 'o:gone', 'b:Role']))).toEqual(['b:Need', 'b:Role']);
		expect(ids(shownColumns('character', groups, []))).toEqual([]);
		expect(ids(shownColumns('character', groups, undefined))).toEqual(defaultTableColumns('character', groups));
		expect(ids(shownColumns('character', groups, ['o:gone']))).toEqual(defaultTableColumns('character', groups));
	});
});

describe('what a cell shows', () => {
	it('reads a renamed built-in field', () => {
		const fm = { papel: 'Hero', 'storygrid-schema': schema([{ label: 'Papel', type: 'text', builtIn: 'Role' }]) };
		expect(cellRaw({ id: 'b:Role', label: 'Papel', numeric: false }, fm)).toBe('Hero');
	});

	it('reads the writer’s own field by its name, with or without a schema entry', () => {
		expect(cellRaw({ id: 'o:eye colour', label: 'Eye Colour', numeric: false }, { 'eye-colour': 'Grey' })).toBe('Grey');
		const fm = { 'field-x': 7, 'storygrid-schema': schema([{ label: 'Glück', type: 'number', key: 'field-x' }]) };
		expect(cellRaw({ id: 'o:glück', label: 'Glück', numeric: true }, fm)).toBe(7);
	});

	it('formats values as one line', () => {
		expect(formatCell('[[Mara Ferrow|Mara]] and [[Tobin]]')).toBe('Mara and Tobin');
		expect(formatCell(['brave', 'tired'])).toBe('brave, tired');
		expect(formatCell(true)).toBe('Yes');
		expect(formatCell(false, { yes: 'Sí', no: 'No' })).toBe('No');
		expect(formatCell(42)).toBe('42');
		expect(formatCell('two\nlines')).toBe('two lines');
		expect(formatCell(null)).toBe('');
		expect(formatCell({ a: 1 })).toBe('');
		expect(formatCell('{"year":940,"month":3}')).toBe('940-3');
		expect(formatCell('{"year":12,"era":"AE"}')).toBe('AE 12');
	});
});

describe('sorting', () => {
	type Row = { name: string; v: string };
	const rows: Row[] = [
		{ name: 'a', v: '29' }, { name: 'b', v: '' }, { name: 'c', v: 'about 7' }, { name: 'd', v: 'unknown' }, { name: 'e', v: '78' },
	];
	const names = (r: Row[]) => r.map((x) => x.name).join('');

	it('cycles A–Z, Z–A, usual order', () => {
		let s = cycleSort({ id: null, dir: 1 }, 'b:Age');
		expect(s).toEqual({ id: 'b:Age', dir: 1 });
		s = cycleSort(s, 'b:Age');
		expect(s).toEqual({ id: 'b:Age', dir: -1 });
		expect(cycleSort(s, 'b:Age')).toEqual({ id: null, dir: 1 });
		expect(cycleSort(s, 'b:Role')).toEqual({ id: 'b:Role', dir: 1 });
	});

	it('sorts numbers as numbers, words after numbers, blanks always last', () => {
		expect(names(sortRows(rows, (r) => r.v, true, 1))).toBe('caedb');
		expect(names(sortRows(rows, (r) => r.v, true, -1))).toBe('eacdb');
	});

	it('sorts text A to Z with blanks last either way', () => {
		const t: Row[] = [{ name: '1', v: 'mentor' }, { name: '2', v: '' }, { name: '3', v: 'Ally' }, { name: '4', v: 'foil' }];
		expect(names(sortRows(t, (r) => r.v, false, 1))).toBe('3412');
		expect(names(sortRows(t, (r) => r.v, false, -1))).toBe('1432');
	});

	it('keeps the usual order for ties', () => {
		const t: Row[] = [{ name: 'x', v: '5' }, { name: 'y', v: '5' }];
		expect(names(sortRows(t, (r) => r.v, true, -1))).toBe('xy');
	});

	it('finds the first number in a cell', () => {
		expect(sortNumber('about 40')).toBe(40);
		expect(sortNumber('1,5')).toBe(1.5);
		expect(sortNumber('-3')).toBe(-3);
		expect(sortNumber('old')).toBeNull();
		expect(sortNumber('mid-40s')).toBe(40);
		expect(sortNumber('1,200 years')).toBe(1200);
		expect(sortNumber('about -5')).toBe(-5);
	});
});

describe('choosing and ordering columns', () => {
	it('shows a column at the end, hides it again', () => {
		expect(toggleColumn(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
		expect(toggleColumn(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
	});

	it('drags a column onto another', () => {
		expect(moveColumnTo(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
		expect(moveColumnTo(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
		expect(moveColumnTo(['a', 'b'], 'x', 'a')).toEqual(['x', 'a', 'b']);
		expect(moveColumnTo(['a', 'b'], 'a', 'missing')).toEqual(['a', 'b']);
		expect(moveColumnTo(['a', 'b'], 'a', 'a')).toEqual(['a', 'b']);
	});

	it('moves a column one place with the keyboard', () => {
		expect(moveColumnBy(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
		expect(moveColumnBy(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
	});
});

describe('column widths', () => {
	it('fits the widest cell or the title, within limits', () => {
		expect(fitColumnWidth([40, 52.2, 30], 20, 24, 280)).toBe(77);
		expect(fitColumnWidth([10], 60, 24, 280)).toBe(84);
		expect(fitColumnWidth([], 5, 0, 280)).toBe(MIN_COLUMN_WIDTH);
		expect(fitColumnWidth([900], 20, 24, 280)).toBe(280);
	});

	it('keeps a dragged width within limits', () => {
		expect(clampColumnWidth(10)).toBe(MIN_COLUMN_WIDTH);
		expect(clampColumnWidth(5000)).toBe(MAX_COLUMN_WIDTH);
		expect(clampColumnWidth(123.6)).toBe(124);
		expect(clampColumnWidth(NaN)).toBe(MIN_COLUMN_WIDTH);
	});

	it('lays out fixed columns and a filler', () => {
		expect(columnTracks([200, 80])).toBe('200px 80px minmax(0, 1fr)');
	});
});
