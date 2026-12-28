import { bottomClearance, MAX_BOTTOM_LIFT } from './bottom-clearance';

describe('bottomClearance', () => {
	it('lifts the bar above a floating toolbar that covers the bottom of the view', () => {
		// View ends at 800; Obsidian's toolbar floats from 740 down; safe area ends at 780.
		expect(bottomClearance(800, 780, [740])).toBe(68);
	});

	it('clears the iPhone home bar when nothing floats over the view', () => {
		// The safe-area probe already keeps its own small margin (home bar 34 + 8).
		expect(bottomClearance(800, 758, [])).toBe(42);
	});

	it('needs nothing when the view already ends above everything', () => {
		expect(bottomClearance(700, 780, [740])).toBe(0);
		expect(bottomClearance(700, 780, [])).toBe(0);
	});

	it('ignores toolbars that are not on screen or not near the bottom', () => {
		expect(bottomClearance(800, 800, [Number.NaN, 900])).toBe(0);
		// The editing toolbar above an open keyboard is far up: not in the bar's way.
		expect(bottomClearance(800, 800, [430])).toBe(0);
	});

	it('never lifts more than the cap, and a hidden view (size 0) needs nothing', () => {
		expect(bottomClearance(800, 500, [])).toBe(MAX_BOTTOM_LIFT);
		expect(bottomClearance(0, 0, [-50])).toBe(0);
	});

	it('takes the highest of several things in the way', () => {
		expect(bottomClearance(800, 780, [760, 700], 8)).toBe(108);
	});
});
