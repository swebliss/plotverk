import { DEFAULT_SETTINGS } from '../default-settings';
import {
	BUILT_IN_PALETTE_IDS,
	isBuiltInPalette,
	nextPaletteName,
	renamePalette,
	deletePalette,
} from './palettes';

const builtIn = DEFAULT_SETTINGS.colorPalettes;
const own = [
	{ id: 'own1', name: 'Mine', colors: ['#111111'] },
	{ id: 'own2', name: 'Other', colors: ['#222222', '#333333'] },
];
const all = () => [...builtIn.map((p) => ({ ...p })), ...own.map((p) => ({ ...p }))];
const name = (n: number) => `Palette ${n}`;

describe('isBuiltInPalette', () => {
	test('knows shipped palettes and not the writers own', () => {
		expect(BUILT_IN_PALETTE_IDS.size).toBe(builtIn.length);
		expect(isBuiltInPalette(builtIn[0].id)).toBe(true);
		expect(isBuiltInPalette('own1')).toBe(false);
	});
});

describe('nextPaletteName', () => {
	test('counts only own palettes', () => {
		expect(nextPaletteName(builtIn, name)).toBe('Palette 1');
		expect(nextPaletteName(all(), name)).toBe('Palette 3');
	});
	test('skips a name that is already taken', () => {
		const list = [{ id: 'a', name: 'Palette 2', colors: [] }];
		expect(nextPaletteName(list, name)).toBe('Palette 3');
		const list2 = [...all(), { id: 'x', name: 'Palette 4', colors: [] }];
		expect(nextPaletteName(list2, name)).toBe('Palette 5');
	});
	test('a built-in palette name is also treated as taken', () => {
		const result = nextPaletteName(builtIn, (n) => (n === 1 ? builtIn[0].name : `ok ${n}`));
		expect(result).toBe('ok 2');
	});
});

describe('renamePalette', () => {
	test('renames an own palette and trims', () => {
		const out = renamePalette(all(), 'own1', '  New  ');
		expect(out.find((p) => p.id === 'own1')?.name).toBe('New');
	});
	test('empty name keeps the old name', () => {
		const out = renamePalette(all(), 'own1', '   ');
		expect(out.find((p) => p.id === 'own1')?.name).toBe('Mine');
	});
	test('built-in and unknown ids are refused', () => {
		const before = all();
		expect(renamePalette(before, builtIn[0].id, 'Hacked').map((p) => p.name)).toEqual(before.map((p) => p.name));
		expect(renamePalette(before, 'nope', 'X').map((p) => p.name)).toEqual(before.map((p) => p.name));
	});
	test('does not mutate the input', () => {
		const before = all();
		const snapshot = JSON.stringify(before);
		const out = renamePalette(before, 'own1', 'New');
		expect(JSON.stringify(before)).toBe(snapshot);
		expect(out).not.toBe(before);
	});
});

describe('deletePalette', () => {
	test('built-in is refused', () => {
		const out = deletePalette({ colorPalettes: all(), activeColorPaletteId: 'own1' }, builtIn[0].id);
		expect(out.colorPalettes).toHaveLength(all().length);
		expect(out.activeColorPaletteId).toBe('own1');
	});
	test('unknown id changes nothing', () => {
		const out = deletePalette({ colorPalettes: all(), activeColorPaletteId: 'own1' }, 'nope');
		expect(out.colorPalettes).toHaveLength(all().length);
	});
	test('deleting a non-active palette leaves the active id alone', () => {
		const out = deletePalette({ colorPalettes: all(), activeColorPaletteId: 'own2' }, 'own1');
		expect(out.colorPalettes.some((p) => p.id === 'own1')).toBe(false);
		expect(out.activeColorPaletteId).toBe('own2');
	});
	test('deleting the active palette falls back to the default', () => {
		const out = deletePalette({ colorPalettes: all(), activeColorPaletteId: 'own1' }, 'own1');
		expect(out.activeColorPaletteId).toBe(DEFAULT_SETTINGS.activeColorPaletteId);
	});
	test('falls back to the first remaining when the default is gone', () => {
		const list = [{ id: 'own1', name: 'A', colors: [] }, { id: 'own2', name: 'B', colors: [] }];
		const out = deletePalette({ colorPalettes: list, activeColorPaletteId: 'own1' }, 'own1');
		expect(out.activeColorPaletteId).toBe('own2');
	});
	test('does not mutate the input', () => {
		const list = all();
		const snapshot = JSON.stringify(list);
		const out = deletePalette({ colorPalettes: list, activeColorPaletteId: 'own1' }, 'own1');
		expect(JSON.stringify(list)).toBe(snapshot);
		expect(out.colorPalettes).not.toBe(list);
	});
});
