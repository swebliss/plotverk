// Pure — no Obsidian imports.
//
// Several Plot Grid cards moved together, kept per project so the Activity
// history can show each move with Undo / Redo — days later too. Stored in
// settings.dashboard.gridMoves[projectRoot], mirrored into pvbackup/Project
// data.json, re-keyed when the project folder moves (like textChanges).

import type { CellMove } from '../grid-group-move';

export interface GridMoveRecord {
	id: string;
	/** ISO time of the move. */
	at: string;
	/** The grid file (its path then; follows renames and moves). */
	gridPath: string;
	/** The grid's own id, so an Undo never acts on a different grid that took over the path. */
	gridId: string;
	gridName: string;
	/** How many cards the writer moved (cards that only made way are not counted). */
	count: number;
	/** Every card's move, the cards that made way included. */
	moves: CellMove[];
	/** 'applied' → the history row offers Undo; 'undone' → Redo. */
	state: 'applied' | 'undone';
}

/** Oldest records past this many per project are dropped. */
export const MAX_GRID_MOVES = 200;

export function newGridMoveId(now: Date = new Date()): string {
	return `gm-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Add a record to a project's list (newest last), keeping at most MAX_GRID_MOVES. Mutates `map`. */
export function addGridMove(map: Record<string, GridMoveRecord[]>, root: string, record: GridMoveRecord): void {
	const list = Array.isArray(map[root]) ? map[root] : (map[root] = []);
	list.push(record);
	if (list.length > MAX_GRID_MOVES) list.splice(0, list.length - MAX_GRID_MOVES);
}

/** The record with this id, wherever it is kept. */
export function findGridMove(
	map: Record<string, GridMoveRecord[]> | undefined,
	id: string,
): { root: string; record: GridMoveRecord } | null {
	for (const [root, list] of Object.entries(map ?? {})) {
		if (!Array.isArray(list)) continue;
		const record = list.find((r) => r?.id === id);
		if (record) return { root, record };
	}
	return null;
}

/** Merge two projects' lists on a move onto a folder that already has some: every record kept once, oldest first. */
export function mergeGridMoves(kept: GridMoveRecord[], moved: GridMoveRecord[]): GridMoveRecord[] {
	const seen = new Set<string>();
	const out: GridMoveRecord[] = [];
	for (const r of [...kept, ...moved]) {
		if (!r || seen.has(r.id)) continue;
		seen.add(r.id);
		out.push(r);
	}
	return out.sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-MAX_GRID_MOVES);
}

/** Point every grid path through `map` (a rename or move). Mutates; returns true when something changed. */
export function remapGridMovePaths(records: GridMoveRecord[], map: (p: string) => string): boolean {
	let changed = false;
	for (const r of records) {
		if (!r || typeof r.gridPath !== 'string') continue;
		const next = map(r.gridPath);
		if (next !== r.gridPath) { r.gridPath = next; changed = true; }
	}
	return changed;
}

function isMove(m: unknown): m is CellMove {
	const x = m as Partial<CellMove> | null;
	return !!x && typeof x.cardId === 'string'
		&& typeof x.fromRowId === 'string' && typeof x.fromColId === 'string'
		&& typeof x.toRowId === 'string' && typeof x.toColId === 'string';
}

/**
 * Records as they may come back from settings or a recovered data copy:
 * damaged ones are mended (bad moves dropped) or left out, so nothing
 * downstream ever throws on them. Returns new arrays.
 */
export function cleanGridMoves(raw: unknown): GridMoveRecord[] {
	if (!Array.isArray(raw)) return [];
	const out: GridMoveRecord[] = [];
	for (const r of raw as Array<Partial<GridMoveRecord> | null>) {
		if (!r || typeof r !== 'object') continue;
		if (typeof r.id !== 'string' || typeof r.at !== 'string' || typeof r.gridPath !== 'string' || typeof r.gridId !== 'string') continue;
		if (r.state !== 'applied' && r.state !== 'undone') continue;
		const moves = Array.isArray(r.moves) ? r.moves.filter(isMove).map((m) => ({ ...m })) : [];
		if (!moves.length) continue;
		out.push({
			id: r.id, at: r.at, gridPath: r.gridPath, gridId: r.gridId,
			gridName: typeof r.gridName === 'string' ? r.gridName : '',
			count: typeof r.count === 'number' && r.count > 0 ? Math.floor(r.count) : moves.length,
			moves, state: r.state,
		});
	}
	return out;
}
