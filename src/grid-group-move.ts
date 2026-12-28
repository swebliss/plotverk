// Pure — no Obsidian imports.
//
// Moving several Plot Grid cards at once. The selected cards travel as one
// block: every card moves by the same number of rows and columns, so their
// layout relative to each other stays. The block stops at the grid's edge.
// A card that sits where the block lands (and is not part of it) takes one of
// the spots the block left behind — for a single card this is the same swap
// a one-card drag does. Cards are only ever moved, never removed.

import { GridData, SceneCard, sortByOrder } from './grid-data';

/** One card's move, by row/column id (ids survive rows and columns being reordered). */
export interface CellMove {
	cardId: string;
	fromRowId: string;
	fromColId: string;
	toRowId: string;
	toColId: string;
}

interface Layout {
	rowIds: string[];
	colIds: string[];
	rowIdx: Map<string, number>;
	colIdx: Map<string, number>;
}

function layoutOf(grid: GridData): Layout {
	const rowIds = sortByOrder(grid.rows).map((r) => r.id);
	const colIds = sortByOrder(grid.columns).map((c) => c.id);
	return {
		rowIds,
		colIds,
		rowIdx: new Map(rowIds.map((id, i) => [id, i])),
		colIdx: new Map(colIds.map((id, i) => [id, i])),
	};
}

/** Where a card sits as [row index, column index], or null when its row or column is gone. */
function posOf(layout: Layout, card: SceneCard): [number, number] | null {
	const r = layout.rowIdx.get(card.rowId);
	const c = layout.colIdx.get(card.colId);
	return r === undefined || c === undefined ? null : [r, c];
}

const key = (r: number, c: number) => `${r},${c}`;

/** The selected cards that are really on the grid (a card whose row or column is gone can't move). */
function groupCards(grid: GridData, layout: Layout, cardIds: Iterable<string>): SceneCard[] {
	const wanted = new Set(cardIds);
	return grid.cards.filter((c) => wanted.has(c.id) && posOf(layout, c) !== null);
}

/**
 * Every card inside the rectangle spanned by two cards (Shift-click), in
 * reading order. Empty when either card is missing or off the grid.
 */
export function cardsInRect(grid: GridData, aId: string, bId: string): string[] {
	const layout = layoutOf(grid);
	const a = grid.cards.find((c) => c.id === aId);
	const b = grid.cards.find((c) => c.id === bId);
	const pa = a ? posOf(layout, a) : null;
	const pb = b ? posOf(layout, b) : null;
	if (!pa || !pb) return [];
	const [r0, r1] = [Math.min(pa[0], pb[0]), Math.max(pa[0], pb[0])];
	const [c0, c1] = [Math.min(pa[1], pb[1]), Math.max(pa[1], pb[1])];
	return grid.cards
		.map((card) => ({ card, p: posOf(layout, card) }))
		.filter(({ p }) => !!p && p[0] >= r0 && p[0] <= r1 && p[1] >= c0 && p[1] <= c1)
		.sort((x, y) => x.p![0] - y.p![0] || x.p![1] - y.p![1])
		.map(({ card }) => card.id);
}

/** The asked-for shift, cut back so no card of the group leaves the grid. */
export function clampGroupOffset(
	grid: GridData, cardIds: Iterable<string>, dRow: number, dCol: number,
): { dRow: number; dCol: number } {
	const layout = layoutOf(grid);
	const positions = groupCards(grid, layout, cardIds).map((c) => posOf(layout, c)!);
	if (!positions.length) return { dRow: 0, dCol: 0 };
	const minR = Math.min(...positions.map((p) => p[0]));
	const maxR = Math.max(...positions.map((p) => p[0]));
	const minC = Math.min(...positions.map((p) => p[1]));
	const maxC = Math.max(...positions.map((p) => p[1]));
	const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
	return {
		dRow: clamp(Math.round(dRow), -minR, layout.rowIds.length - 1 - maxR),
		dCol: clamp(Math.round(dCol), -minC, layout.colIds.length - 1 - maxC),
	};
}

/**
 * The moves that shift the group by (dRow, dCol), clamped to the grid's edge.
 * Includes the moves of cards in the way, which take the spots the group left
 * (each walks back along the shift until it reaches a freed spot — for one
 * card that is exactly the dragged card's old spot). Empty when nothing moves.
 */
export function planGroupMove(grid: GridData, cardIds: Iterable<string>, dRow: number, dCol: number): CellMove[] {
	const layout = layoutOf(grid);
	const group = groupCards(grid, layout, cardIds);
	if (!group.length) return [];
	const off = clampGroupOffset(grid, group.map((c) => c.id), dRow, dCol);
	if (off.dRow === 0 && off.dCol === 0) return [];

	const groupIds = new Set(group.map((c) => c.id));
	const targets = new Set<string>();
	const moves: CellMove[] = [];
	for (const card of group) {
		const [r, c] = posOf(layout, card)!;
		const tr = r + off.dRow;
		const tc = c + off.dCol;
		targets.add(key(tr, tc));
		moves.push({ cardId: card.id, fromRowId: card.rowId, fromColId: card.colId, toRowId: layout.rowIds[tr], toColId: layout.colIds[tc] });
	}

	// Cards in the way: walk back along the shift to the first spot the group does not land on.
	const taken = new Set<string>();
	for (const card of grid.cards) {
		if (groupIds.has(card.id)) continue;
		const p = posOf(layout, card);
		if (!p || !targets.has(key(p[0], p[1]))) continue;
		let r = p[0] - off.dRow;
		let c = p[1] - off.dCol;
		while (targets.has(key(r, c))) { r -= off.dRow; c -= off.dCol; }
		// Two cards in one spot (a damaged file) would both walk to the same freed spot: refuse the move.
		if (taken.has(key(r, c))) return [];
		taken.add(key(r, c));
		moves.push({ cardId: card.id, fromRowId: card.rowId, fromColId: card.colId, toRowId: layout.rowIds[r], toColId: layout.colIds[c] });
	}
	return moves;
}

/**
 * Play recorded moves forward ('redo', also used for a fresh plan) or back
 * ('undo'). A card is moved only when it still sits where the move left it
 * (or, for redo, where it started) and its destination is free — or is being
 * freed by another card moving in the same step. Cards moved or deleted since
 * stay where they are and are counted in `left`. Nothing is ever removed.
 */
export function replayCellMoves(
	grid: GridData, moves: CellMove[], direction: 'undo' | 'redo',
): { grid: GridData; done: number; left: number } {
	const layout = layoutOf(grid);
	const byId = new Map(grid.cards.map((c) => [c.id, c]));
	const now = (m: CellMove) => direction === 'undo' ? [m.toRowId, m.toColId] : [m.fromRowId, m.fromColId];
	const dest = (m: CellMove) => direction === 'undo' ? [m.fromRowId, m.fromColId] : [m.toRowId, m.toColId];

	// Each card once (a damaged record could name one twice).
	const seen = new Set<string>();
	let eligible = moves.filter((m) => {
		if (seen.has(m.cardId)) return false;
		seen.add(m.cardId);
		const card = byId.get(m.cardId);
		if (!card) return false;
		const [r, c] = now(m);
		const [dr, dc] = dest(m);
		return card.rowId === r && card.colId === c && layout.rowIdx.has(dr) && layout.colIdx.has(dc);
	});

	// Two moves into one spot would stack cards (only a damaged record could ask for it): keep the first.
	const into = new Set<string>();
	eligible = eligible.filter((m) => {
		const k = dest(m).join('\u0000');
		if (into.has(k)) return false;
		into.add(k);
		return true;
	});

	// A destination still holding a card that is not moving away blocks its move — repeat until stable.
	for (;;) {
		const moving = new Set(eligible.map((m) => m.cardId));
		const next = eligible.filter((m) => {
			const [dr, dc] = dest(m);
			return !grid.cards.some((c) => c.id !== m.cardId && c.rowId === dr && c.colId === dc && !moving.has(c.id));
		});
		if (next.length === eligible.length) break;
		eligible = next;
	}

	if (!eligible.length) return { grid, done: 0, left: seen.size };
	const to = new Map(eligible.map((m) => [m.cardId, dest(m)]));
	return {
		grid: {
			...grid,
			cards: grid.cards.map((c) => {
				const d = to.get(c.id);
				return d ? { ...c, rowId: d[0], colId: d[1] } : c;
			}),
			updatedAt: new Date().toISOString(),
		},
		done: eligible.length,
		left: seen.size - eligible.length,
	};
}
