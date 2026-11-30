import { upgradeStatusColors, PREVIOUS_DEFAULT_STATUS_COLORS } from './status-colors';
import { DEFAULT_SETTINGS } from '../default-settings';

describe('upgradeStatusColors', () => {
	it('swaps untouched old defaults for the new palette', () => {
		const colors = { ...PREVIOUS_DEFAULT_STATUS_COLORS };
		expect(upgradeStatusColors(colors, DEFAULT_SETTINGS.statusColors)).toBe(true);
		expect(colors).toEqual(DEFAULT_SETTINGS.statusColors);
	});

	it('never overwrites a colour the writer picked', () => {
		const colors = { ...PREVIOUS_DEFAULT_STATUS_COLORS, draft: '#123456', final: '#ABCDEF' };
		upgradeStatusColors(colors, DEFAULT_SETTINGS.statusColors);
		expect(colors.draft).toBe('#123456');
		expect(colors.final).toBe('#ABCDEF');
		expect(colors.idea).toBe(DEFAULT_SETTINGS.statusColors.idea);
	});

	it('matches old defaults regardless of letter case', () => {
		const colors = { ...PREVIOUS_DEFAULT_STATUS_COLORS, outline: '#6DB8E8' };
		upgradeStatusColors(colors, DEFAULT_SETTINGS.statusColors);
		expect(colors.outline).toBe(DEFAULT_SETTINGS.statusColors.outline);
	});

	it('reports no change when nothing is an old default', () => {
		const colors = { ...DEFAULT_SETTINGS.statusColors };
		expect(upgradeStatusColors(colors, DEFAULT_SETTINGS.statusColors)).toBe(false);
		expect(colors).toEqual(DEFAULT_SETTINGS.statusColors);
	});

	it('does not touch DEFAULT_SETTINGS', () => {
		const before = { ...DEFAULT_SETTINGS.statusColors };
		upgradeStatusColors({ ...PREVIOUS_DEFAULT_STATUS_COLORS }, DEFAULT_SETTINGS.statusColors);
		expect(DEFAULT_SETTINGS.statusColors).toEqual(before);
	});
});
