// Pure — no Obsidian imports.
//
// Sheets gathered from a series' books into the series Codex, kept per series
// folder so the Activity history can offer Undo, days later too. Stored in
// settings.dashboard.gathers[series folder], mirrored into the series'
// pvbackup/Project data.json, re-keyed when the series folder moves.

import type { GatheredSheet } from '../entities/gather-plan';

export interface GatherRecord {
	id: string;
	/** ISO time. */
	at: string;
	seriesName: string;
	/** The sheets still in the series Codex because of this gather (an Undo takes out the ones it brought back). */
	items: GatheredSheet[];
	/** How many sheets were gathered. */
	count: number;
	/** The safety copies made just before, inside pvbackup. */
	backup: string;
	state: 'applied' | 'undone';
}

const MAX_GATHERS = 50;

export function addGather(map: Record<string, GatherRecord[]>, home: string, record: GatherRecord): void {
	const list = Array.isArray(map[home]) ? map[home] : (map[home] = []);
	list.push(record);
	if (list.length > MAX_GATHERS) list.splice(0, list.length - MAX_GATHERS);
}

export function findGather(map: Record<string, GatherRecord[]> | undefined, id: string): { home: string; record: GatherRecord } | null {
	for (const [home, list] of Object.entries(map ?? {})) {
		const record = Array.isArray(list) ? list.find((r) => r?.id === id) : undefined;
		if (record) return { home, record };
	}
	return null;
}

export function mergeGathers(kept: GatherRecord[], moved: GatherRecord[]): GatherRecord[] {
	const byId = new Map<string, GatherRecord>();
	for (const r of [...kept, ...moved]) if (r && !byId.has(r.id)) byId.set(r.id, r);
	return [...byId.values()].sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-MAX_GATHERS);
}

/**
 * Point the stored paths through `map`. For FOLDER moves only: a gathered
 * sheet the writer renames is found again by its id, and a gather's own moves
 * must never rewrite where the sheets came from.
 */
export function remapGatherPaths(records: GatherRecord[], map: (p: string) => string): boolean {
	let changed = false;
	for (const r of records) {
		if (!r || !Array.isArray(r.items)) continue;
		for (const item of r.items) {
			for (const key of ['book', 'from', 'to'] as const) {
				if (typeof item?.[key] !== 'string') continue;
				const next = map(item[key]);
				if (next !== item[key]) { item[key] = next; changed = true; }
			}
		}
		if (typeof r.backup === 'string') {
			const next = map(r.backup);
			if (next !== r.backup) { r.backup = next; changed = true; }
		}
	}
	return changed;
}

/** Records as they come back from settings or a data copy: damaged ones are left out. Returns new arrays. */
export function cleanGathers(raw: unknown): GatherRecord[] {
	if (!Array.isArray(raw)) return [];
	const out: GatherRecord[] = [];
	for (const r of raw as Array<Partial<GatherRecord> | null>) {
		if (!r || typeof r.id !== 'string' || typeof r.at !== 'string' || (r.state !== 'applied' && r.state !== 'undone')) continue;
		const items = (Array.isArray(r.items) ? r.items : []).filter((i): i is GatheredSheet =>
			!!i && typeof i.from === 'string' && typeof i.to === 'string' && typeof i.book === 'string')
			.map((i) => ({ id: typeof i.id === 'string' ? i.id : null, name: typeof i.name === 'string' ? i.name : '', book: i.book, from: i.from, to: i.to }));
		if (r.state === 'applied' && !items.length) continue;
		out.push({
			id: r.id, at: r.at, items, state: r.state,
			seriesName: typeof r.seriesName === 'string' ? r.seriesName : '',
			count: typeof r.count === 'number' && r.count > 0 ? Math.floor(r.count) : items.length,
			backup: typeof r.backup === 'string' ? r.backup : '',
		});
	}
	return out;
}
