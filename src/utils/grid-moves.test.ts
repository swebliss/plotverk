import { addGridMove, cleanGridMoves, findGridMove, GridMoveRecord, MAX_GRID_MOVES, mergeGridMoves } from './grid-moves';
import { applyPathMove } from './project-move';
import { extractProjectSlice } from './project-data-store';
import { rebaseSlicePaths } from './project-move';
import { buildHistory } from './history';
import type { StorygridSettings } from '../grid-data';

function record(id: string, at = '2026-12-12T10:00:00.000Z', gridPath = 'Novel/Novel.storygrid'): GridMoveRecord {
	return {
		id, at, gridPath, gridId: 'g1', gridName: 'Novel', count: 2, state: 'applied',
		moves: [
			{ cardId: 'a', fromRowId: 'r0', fromColId: 'c0', toRowId: 'r0', toColId: 'c1' },
			{ cardId: 'b', fromRowId: 'r1', fromColId: 'c0', toRowId: 'r1', toColId: 'c1' },
		],
	};
}

describe('grid move records', () => {
	it('keeps at most MAX_GRID_MOVES per project, newest last', () => {
		const map: Record<string, GridMoveRecord[]> = {};
		for (let i = 0; i < MAX_GRID_MOVES + 5; i++) addGridMove(map, 'Novel', record(`m${i}`));
		expect(map.Novel).toHaveLength(MAX_GRID_MOVES);
		expect(map.Novel[MAX_GRID_MOVES - 1].id).toBe(`m${MAX_GRID_MOVES + 4}`);
		expect(findGridMove(map, 'm4')).toBeNull();
		expect(findGridMove(map, 'm5')?.root).toBe('Novel');
	});

	it('mends damaged records and drops broken ones', () => {
		const good = record('ok');
		const out = cleanGridMoves([
			good,
			null,
			{ ...good, id: 7 },
			{ ...good, id: 'bad-state', state: 'maybe' },
			{ ...good, id: 'no-moves', moves: [{ cardId: 'x' }] },
			{ ...good, id: 'mended', count: -1, gridName: 3, moves: [...good.moves, { junk: true }] },
		]);
		expect(out.map((r) => r.id)).toEqual(['ok', 'mended']);
		expect(out[1]).toMatchObject({ count: 2, gridName: '' });
		expect(out[1].moves).toHaveLength(2);
		expect(cleanGridMoves('nope')).toEqual([]);
	});

	it('merges two lists once each, oldest first', () => {
		const merged = mergeGridMoves([record('b', '2026-12-02')], [record('a', '2026-12-01'), record('b', '2026-12-02')]);
		expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
	});

	it('follows the project folder when it moves, grid path included', () => {
		const settings = {
			dashboard: { goals: {}, todos: {}, typedWords: {}, streaks: {}, gridMoves: { Novel: [record('m1')] } },
		} as unknown as StorygridSettings;
		applyPathMove(settings, { oldPath: 'Novel', newPath: 'Books/Novel', isFolder: true } as never);
		const moved = settings.dashboard!.gridMoves!['Books/Novel'];
		expect(moved).toHaveLength(1);
		expect(moved[0].gridPath).toBe('Books/Novel/Novel.storygrid');
		expect(settings.dashboard!.gridMoves!.Novel).toBeUndefined();
	});

	it('goes into the project data copy and is re-pointed when read back elsewhere', () => {
		const dash = { goals: {}, todos: {}, typedWords: {}, streaks: {}, gridMoves: { Novel: [record('m1')] } };
		const slice = extractProjectSlice(dash as never, 'Novel');
		expect(slice.gridMoves).toHaveLength(1);
		const out = rebaseSlicePaths(slice, 'Novel', 'Books/Novel');
		expect(out.gridMoves![0].gridPath).toBe('Books/Novel/Novel.storygrid');
		expect(slice.gridMoves![0].gridPath).toBe('Novel/Novel.storygrid');
	});

	it('shows in the Activity history on its day', () => {
		const days = buildHistory({ todos: [], typedWords: {}, sprints: [], entityCreations: [], gridMoves: [record('m1')] });
		expect(days).toHaveLength(1);
		expect(days[0].events[0]).toMatchObject({ type: 'grid-move', record: { id: 'm1' } });
	});
});
