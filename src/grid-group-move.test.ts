import { GridData, SceneCard } from './grid-data';
import { cardsInRect, clampGroupOffset, planGroupMove, replayCellMoves, CellMove } from './grid-group-move';

/** A rows×cols grid; `cards` maps a card id to "r,c". Row/column orders are shuffled vs. array order on purpose. */
function grid(rows: number, cols: number, cards: Record<string, string>): GridData {
	return {
		version: 1, id: 'g', name: 'G', createdAt: '', updatedAt: '',
		rows: Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, label: '', order: i })).reverse(),
		columns: Array.from({ length: cols }, (_, i) => ({ id: `c${i}`, label: '', order: i })).reverse(),
		cards: Object.entries(cards).map(([id, at]) => {
			const [r, c] = at.split(',');
			return { id, rowId: `r${r}`, colId: `c${c}`, title: id, synopsis: '', color: '', status: 'idea', linkDisplayMode: 'title' } as unknown as SceneCard;
		}),
	};
}

/** Where every card sits, as id → "r,c". */
function where(g: GridData): Record<string, string> {
	const out: Record<string, string> = {};
	for (const c of g.cards) out[c.id] = `${c.rowId.slice(1)},${c.colId.slice(1)}`;
	return out;
}

function apply(g: GridData, moves: CellMove[]): GridData {
	return replayCellMoves(g, moves, 'redo').grid;
}

describe('planGroupMove', () => {
	it('moves the group by the same shift, keeping its shape', () => {
		const g = grid(4, 4, { a: '0,0', b: '1,1', x: '3,3' });
		const out = apply(g, planGroupMove(g, ['a', 'b'], 1, 2));
		expect(where(out)).toEqual({ a: '1,2', b: '2,3', x: '3,3' });
	});

	it('swaps a single card with the occupant, exactly like a one-card drag', () => {
		const g = grid(3, 3, { a: '0,0', x: '0,2' });
		const out = apply(g, planGroupMove(g, ['a'], 0, 2));
		expect(where(out)).toEqual({ a: '0,2', x: '0,0' });
	});

	it('cards in the way take the spots the group left', () => {
		// Shift right by one: a takes b's old spot, b lands on x, x takes a's old spot.
		const g = grid(1, 4, { a: '0,0', b: '0,1', x: '0,2' });
		const out = apply(g, planGroupMove(g, ['a', 'b'], 0, 1));
		expect(where(out)).toEqual({ a: '0,1', b: '0,2', x: '0,0' });
	});

	it('several cards in the way each get their own freed spot', () => {
		const g = grid(2, 4, { a: '0,0', b: '1,0', x: '0,2', y: '1,2' });
		const out = apply(g, planGroupMove(g, ['a', 'b'], 0, 2));
		expect(where(out)).toEqual({ a: '0,2', b: '1,2', x: '0,0', y: '1,0' });
	});

	it('stops at the grid edge instead of pushing a card off', () => {
		const g = grid(3, 3, { a: '0,1', b: '0,2' });
		expect(clampGroupOffset(g, ['a', 'b'], 0, 5)).toEqual({ dRow: 0, dCol: 0 });
		expect(planGroupMove(g, ['a', 'b'], 0, 5)).toEqual([]);
		const out = apply(g, planGroupMove(g, ['a', 'b'], 9, -9));
		expect(where(out)).toEqual({ a: '2,0', b: '2,1' });
	});

	it('never loses or stacks a card', () => {
		const g = grid(3, 3, { a: '0,0', b: '0,1', c: '1,0', x: '1,1', y: '2,2', z: '1,2' });
		const out = apply(g, planGroupMove(g, ['a', 'b', 'c'], 1, 1));
		expect(out.cards).toHaveLength(6);
		const spots = Object.values(where(out));
		expect(new Set(spots).size).toBe(6);
		expect(where(out)).toMatchObject({ a: '1,1', b: '1,2', c: '2,1' });
	});

	it('ignores unknown ids and cards whose row is gone', () => {
		const g = grid(2, 2, { a: '0,0' });
		g.cards.push({ ...g.cards[0], id: 'orphan', rowId: 'gone' });
		const moves = planGroupMove(g, ['a', 'orphan', 'nope'], 1, 0);
		expect(moves.map((m) => m.cardId)).toEqual(['a']);
	});

	it('refuses when a damaged file has two cards in one landing spot', () => {
		const g = grid(1, 3, { a: '0,0', x: '0,1', y: '0,1' });
		expect(planGroupMove(g, ['a'], 0, 1)).toEqual([]);
	});
});

describe('replayCellMoves (undo / redo)', () => {
	it('one undo puts every card back, the swapped ones too', () => {
		const g = grid(2, 4, { a: '0,0', b: '1,0', x: '0,2', y: '1,2' });
		const moves = planGroupMove(g, ['a', 'b'], 0, 2);
		const moved = apply(g, moves);
		const undone = replayCellMoves(moved, moves, 'undo');
		expect(where(undone.grid)).toEqual(where(g));
		expect(undone).toMatchObject({ done: 4, left: 0 });
		const redone = replayCellMoves(undone.grid, moves, 'redo');
		expect(where(redone.grid)).toEqual(where(moved));
	});

	it('a card moved since stays where the writer put it; the rest go back', () => {
		const g = grid(2, 4, { a: '0,0', b: '1,0' });
		const moves = planGroupMove(g, ['a', 'b'], 0, 1);
		const moved = apply(g, moves);
		moved.cards = moved.cards.map((c) => c.id === 'b' ? { ...c, colId: 'c3' } : c);
		const undone = replayCellMoves(moved, moves, 'undo');
		expect(where(undone.grid)).toEqual({ a: '0,0', b: '1,3' });
		expect(undone).toMatchObject({ done: 1, left: 1 });
	});

	it('does not move a card back onto a spot a new card now uses', () => {
		const g = grid(1, 3, { a: '0,0' });
		const moves = planGroupMove(g, ['a'], 0, 2);
		const moved = apply(g, moves);
		moved.cards.push({ ...moved.cards[0], id: 'new', colId: 'c0' });
		const undone = replayCellMoves(moved, moves, 'undo');
		expect(where(undone.grid)).toEqual({ a: '0,2', new: '0,0' });
		expect(undone).toMatchObject({ done: 0, left: 1 });
	});

	it('a deleted card or a deleted row is simply left out', () => {
		const g = grid(2, 2, { a: '0,0', b: '0,1' });
		const moves = planGroupMove(g, ['a', 'b'], 1, 0);
		const moved = apply(g, moves);
		moved.cards = moved.cards.filter((c) => c.id !== 'b');
		moved.rows = moved.rows.filter((r) => r.id !== 'r0');
		const undone = replayCellMoves(moved, moves, 'undo');
		expect(undone.done).toBe(0);
		expect(undone.left).toBe(2);
		expect(undone.grid).toBe(moved);
	});

	it('a card that stays put blocks the card that wanted its spot, and so on down the chain', () => {
		// Shift right: a 0→1, b 1→2. A new card then fills column 0, so a can't go back,
		// so a still holds column 1, so b can't go back either.
		const g = grid(1, 4, { a: '0,0', b: '0,1' });
		const moves = planGroupMove(g, ['a', 'b'], 0, 1);
		const moved = apply(g, moves);
		moved.cards.push({ ...moved.cards[0], id: 'new', colId: 'c0' });
		const undone = replayCellMoves(moved, moves, 'undo');
		expect(where(undone.grid)).toEqual({ a: '0,1', b: '0,2', new: '0,0' });
		expect(undone).toMatchObject({ done: 0, left: 2 });
	});
});

describe('cardsInRect', () => {
	it('selects every card in the rectangle between two cards, in reading order', () => {
		const g = grid(3, 3, { a: '0,0', b: '0,2', c: '1,1', d: '2,2', e: '2,0' });
		expect(cardsInRect(g, 'd', 'a')).toEqual(['a', 'b', 'c', 'e', 'd']);
		expect(cardsInRect(g, 'a', 'c')).toEqual(['a', 'c']);
		expect(cardsInRect(g, 'a', 'missing')).toEqual([]);
	});
});
