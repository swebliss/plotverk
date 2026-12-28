// Pure — no Obsidian imports.
//
// "Gather sheets into the series Codex": which sheets of a series' books would
// move to the series folder, which stay and why, and the same for the Undo.
// Only a plan: nothing here touches a file. When in doubt, a sheet stays.

import { joinVaultPath } from '../utils/safety-paths';

/** A sheet as found in a book's own folder. */
export interface GatherSheet {
	path: string;
	/** The book folder it sits in. */
	book: string;
	id: string | null;
}

export type StayReason =
	/** The series Codex already has a sheet (or a file) with this name. */
	| 'inSeries'
	/** Another book of the series has a sheet with this name. */
	| 'twoBooks'
	/** Another note in the vault has this name: links by name could mean that one. */
	| 'sameName'
	/** Its editor is open, maybe with unsaved words. */
	| 'open'
	/** It sits in a folder the writer made, outside the book's Codex folder. */
	| 'ownFolder'
	/** A grid or timeline that names it can't be updated (newer Plotverk, or unreadable). */
	| 'locked'
	/** The series already has a picture folder with this name. */
	| 'pictures'
	/** It links by name to something there are two of: from its new place the link could open the other one. */
	| 'links';

export interface GatherMove extends GatherSheet {
	name: string;
	to: string;
}

export interface GatherStay {
	name: string;
	path: string;
	reason: StayReason;
	/** The other file the reason is about. */
	other?: string;
}

export interface GatherPlan {
	moves: GatherMove[];
	stays: GatherStay[];
}

export interface GatherFacts {
	/** The series folder. */
	home: string;
	/** Every book folder of the series. */
	books: readonly string[];
	sheets: readonly GatherSheet[];
	/** Every note in the vault (Plotverk's own safety copies left out). */
	notes: readonly string[];
	/** Something lives at this path (capitals ignored). */
	exists: (path: string) => boolean;
	isOpen: (path: string) => boolean;
	/** The grid or timeline that names this sheet and must not be written, if any. */
	lockedBy: (path: string) => string | null;
	/** The picture folder this sheet would get, when it has pictures and that folder is there already. */
	picturesTaken: (sheet: GatherSheet, to: string) => string | null;
	/** A name this sheet links to that belongs to more than one file, if any. */
	linksToTwin: (path: string) => string | null;
}

export function sheetNameOf(path: string): string {
	return (path.split('/').pop() ?? path).replace(/\.md$/i, '');
}

export function folderOfPath(path: string): string {
	const i = path.lastIndexOf('/');
	return i === -1 ? '' : path.slice(0, i);
}

const inside = (folder: string, path: string): boolean => folder === '' || path.startsWith(`${folder}/`);

/** Every note path by its lower-case name. */
export function notesByName(notes: readonly string[]): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const p of notes) {
		const key = sheetNameOf(p).toLowerCase();
		const list = out.get(key);
		if (list) list.push(p); else out.set(key, [p]);
	}
	return out;
}

export function planGather(facts: GatherFacts): GatherPlan {
	const { home, books } = facts;
	const byName = notesByName(facts.notes);
	const plan: GatherPlan = { moves: [], stays: [] };
	const seen = new Set<string>();

	for (const sheet of [...facts.sheets].sort((a, b) => a.path.localeCompare(b.path))) {
		if (sheet.book === home || seen.has(sheet.path)) continue; // already there
		seen.add(sheet.path);
		const name = sheetNameOf(sheet.path);
		const stay = (reason: StayReason, other?: string) => plan.stays.push({ name, path: sheet.path, reason, ...(other ? { other } : {}) });

		const within = sheet.book === '' ? sheet.path : sheet.path.slice(sheet.book.length + 1);
		const inCodex = /^codex\/(.+)$/i.exec(within);
		if (!inCodex) { stay('ownFolder'); continue; }
		const to = joinVaultPath(home, 'Codex', inCodex[1]);

		// The deepest book folder decides whose note it is: a book can sit inside the series folder.
		const ownerOf = (p: string) => [home, ...books].filter((r) => inside(r, p)).sort((a, b) => b.length - a.length)[0];
		const others = (byName.get(name.toLowerCase()) ?? []).filter((p) => p !== sheet.path);
		const inSeries = others.find((p) => ownerOf(p) === home);
		if (inSeries || facts.exists(to)) { stay('inSeries', inSeries ?? to); continue; }
		const inBook = others.find((p) => ownerOf(p) !== undefined && ownerOf(p) !== sheet.book);
		if (inBook) { stay('twoBooks', inBook); continue; }
		if (others.length) { stay('sameName', others[0]); continue; }
		if (facts.isOpen(sheet.path)) { stay('open'); continue; }
		const locked = facts.lockedBy(sheet.path);
		if (locked) { stay('locked', locked); continue; }
		const pictures = facts.picturesTaken(sheet, to);
		if (pictures) { stay('pictures', pictures); continue; }
		const twin = facts.linksToTwin(sheet.path);
		if (twin) { stay('links', twin); continue; }
		plan.moves.push({ ...sheet, name, to });
	}
	return plan;
}

// ─── Undo ────────────────────────────────────────────────────────────────────

/** One gathered sheet, as kept in the record. */
export interface GatheredSheet {
	id: string | null;
	name: string;
	/** Its book's folder. */
	book: string;
	from: string;
	to: string;
}

export type UndoStay =
	/** The sheet is gone (deleted), or the writer moved it somewhere else since. */
	| 'gone' | 'moved'
	/** Its book's folder is gone. */
	| 'noBook'
	/** Another note took its old place, or has its name. */
	| 'taken' | 'sameName'
	| 'open' | 'locked'
	/** Something sits in its place that can't be told to be this sheet (its id is gone, or not read yet). */
	| 'unsure'
	/** As for the gather itself. */
	| 'links';

export interface UndoPlan {
	moves: Array<{ item: GatheredSheet; at: string; to: string }>;
	/** Already in its book again (moved back by hand, or an Undo that was cut short). */
	back: GatheredSheet[];
	stays: Array<{ item: GatheredSheet; reason: UndoStay; other?: string }>;
}

export interface UndoFacts {
	notes: readonly string[];
	/** The `storygrid-id` of the note at a path. */
	idAt: (path: string) => string | null;
	exists: (path: string) => boolean;
	isOpen: (path: string) => boolean;
	lockedBy: (path: string) => string | null;
	linksToTwin: (path: string) => string | null;
}

/**
 * Only a sheet the writer put somewhere else is let go. One that can't be found
 * may still be on its way (another device syncing) or come back from the trash:
 * it keeps its Undo.
 */
export const FINAL_UNDO_STAYS: ReadonlySet<UndoStay> = new Set(['moved']);

export function planUngather(items: readonly GatheredSheet[], facts: UndoFacts): UndoPlan {
	const here = new Set(facts.notes);
	const byName = notesByName(facts.notes);
	const byId = new Map<string, string[]>();
	for (const p of facts.notes) {
		const id = facts.idAt(p);
		if (id) byId.set(id, [...(byId.get(id) ?? []), p]);
	}
	const plan: UndoPlan = { moves: [], back: [], stays: [] };

	for (const item of items) {
		const stay = (reason: UndoStay, other?: string) => plan.stays.push({ item, reason, ...(other ? { other } : {}) });
		const isIt = (p: string) => here.has(p) && item.id !== null && facts.idAt(p) === item.id;
		// Where the sheet is now: its place in the series, else wherever its id is found.
		let at = isIt(item.to) ? item.to : null;
		if (!at && isIt(item.from)) { plan.back.push(item); continue; }
		if (!at && item.id) {
			const found = byId.get(item.id) ?? [];
			// Renamed since: same folder, new name. It keeps the new name.
			const renamed = found.filter((p) => folderOfPath(p).toLowerCase() === folderOfPath(item.to).toLowerCase());
			if (found.length === 1 && renamed.length === 1) at = renamed[0];
			else if (found.length) { stay('moved', found[0]); continue; }
		}
		if (!at) {
			if (here.has(item.to) && facts.idAt(item.to) === null) stay('unsure', item.to); else stay('gone');
			continue;
		}
		if (item.book !== '' && !facts.exists(item.book)) { stay('noBook'); continue; }
		const name = sheetNameOf(at);
		const to = joinVaultPath(folderOfPath(item.from), `${name}.md`);
		if (facts.exists(to)) { stay('taken', to); continue; }
		const twin = (byName.get(name.toLowerCase()) ?? []).find((p) => p !== at);
		if (twin) { stay('sameName', twin); continue; }
		if (facts.isOpen(at)) { stay('open'); continue; }
		const locked = facts.lockedBy(at);
		if (locked) { stay('locked', locked); continue; }
		const linked = facts.linksToTwin(at);
		if (linked) { stay('links', linked); continue; }
		plan.moves.push({ item, at, to });
	}
	return plan;
}
