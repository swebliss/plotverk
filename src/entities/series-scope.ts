// Pure — no Obsidian imports. Which folders hold the Codex a book uses.
import type { BookRecord, SeriesRecord } from '../grid-data';
import { assignRoot } from './entity-index';

/**
 * A series is a bookshelf with ONE Codex; its books are desks. This module is
 * the one answer to "which folders hold the Codex for this book" and "where
 * does a new sheet go", used by every list, picker and creation path:
 *
 * - a book in a series: the series folder and every book folder of that series
 *   (also a book kept outside the series folder), never another story that
 *   happens to sit inside the series folder;
 * - a standalone book: its own folder;
 * - Series mode off: every folder on its own, exactly as without series.
 */

export interface SeriesSettings {
	isSeriesMode?: boolean;
	seriesRegistry?: Record<string, SeriesRecord>;
	bookRegistry?: Record<string, BookRecord>;
}

export interface CodexScope {
	/** The series this belongs to; null for a standalone book (or with Series mode off). */
	seriesId: string | null;
	/** The series' name; '' when standalone. */
	seriesName: string;
	/** Where shared sheets are saved: the series folder, or the book's own folder. */
	home: string;
	/** Folders whose sheets belong here, with everything inside them ('' = the whole vault). */
	folders: string[];
	/** One of the books sits at the top of the vault: only sheets that no other project owns count for it. */
	vaultRootBook: boolean;
	/** The series' books, by folder. */
	books: Array<{ root: string; name: string }>;
	/** Folders of the other series: never part of this one, even when nested in it. */
	foreign: string[];
}

/** Kinds that stay with their own book: the manuscript, its timeline and its research. */
const BOOK_KINDS: ReadonlySet<string> = new Set(['scene', 'event', 'research']);

export function staysWithBook(kind: string): boolean {
	return BOOK_KINDS.has(kind);
}

/** A folder as typed in Settings: "/Saga/", "Saga//" and "Saga" are the same folder. */
export function cleanFolderPath(root: string): string {
	return root.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
}
const clean = cleanFolderPath;

function folderOf(gridPath: string): string {
	const at = gridPath.lastIndexOf('/');
	return at === -1 ? '' : gridPath.slice(0, at);
}

function contains(folder: string, root: string): boolean {
	return folder === '' || root === folder || root.startsWith(`${folder}/`);
}

function standalone(root: string): CodexScope {
	return { seriesId: null, seriesName: '', home: root, folders: [root], vaultRootBook: false, books: [], foreign: [] };
}

/**
 * The Codex scope of a project folder (a book's folder or a series folder).
 * A folder registered as a book belongs to that book's series; otherwise it
 * can be a series folder itself. Anything else stands alone.
 */
export function codexScopeFor(projectRoot: string, settings: SeriesSettings): CodexScope {
	const root = clean(projectRoot);
	if (!settings.isSeriesMode) return standalone(root);
	// A series without a folder has no shared Codex to point at.
	const series = Object.fromEntries(Object.entries(settings.seriesRegistry ?? {}).filter(([, s]) => clean(s.rootPath) !== ''));
	const books = Object.values(settings.bookRegistry ?? {}).filter((b) => b.gridPath && series[b.seriesId]);
	const seriesId = books.find((b) => folderOf(b.gridPath) === root)?.seriesId
		?? Object.keys(series).find((id) => clean(series[id].rootPath) === root);
	if (seriesId === undefined) return standalone(root);

	const home = clean(series[seriesId].rootPath);
	const own: Array<{ root: string; name: string }> = [];
	for (const b of books) {
		if (b.seriesId !== seriesId) continue;
		const r = folderOf(b.gridPath);
		if (!own.some((o) => o.root === r)) own.push({ root: r, name: b.name });
	}
	const folders = [home];
	for (const { root: r } of own) {
		if (r !== '' && !folders.some((f) => contains(f, r))) folders.push(r);
	}
	const foreign: string[] = [];
	for (const [id, s] of Object.entries(series)) if (id !== seriesId) foreign.push(clean(s.rootPath));
	for (const b of books) if (b.seriesId !== seriesId) foreign.push(folderOf(b.gridPath));
	return {
		seriesId,
		seriesName: series[seriesId].name,
		home,
		folders,
		vaultRootBook: own.some((o) => o.root === ''),
		books: own,
		foreign: [...new Set(foreign)].filter((f) => f !== home && !own.some((o) => o.root === f)),
	};
}

/**
 * The Codex scope a note in the project folder `projectRoot` lives with: its own,
 * or, for a second grid kept inside a series' book, that book's (it is part of
 * the book, see `scopeHoldsRoot`). `roots` = every known project folder.
 */
export function codexScopeAround(projectRoot: string, roots: readonly string[], settings: SeriesSettings): CodexScope {
	const own = codexScopeFor(projectRoot, settings);
	if (own.seriesId !== null) return own;
	for (const r of roots) {
		if (r === '' || !own.home.startsWith(`${r}/`)) continue;
		const scope = codexScopeFor(r, settings);
		if (scope.seriesId !== null && scopeHoldsRoot(scope, own.home)) return scope;
	}
	return own;
}

/**
 * Does the project folder `ownerRoot` (the one a sheet sits in) belong to this
 * scope? In a series only the series folder and its own books do: another story
 * kept inside the series folder stands alone.
 *
 * `guests`: a screen that shows the whole series folder (the Codex, the maps)
 * also lists such a story, as it always did. Never for pickers, or for anything
 * that writes on other sheets.
 */
export function scopeHoldsRoot(scope: CodexScope, ownerRoot: string, guests = false): boolean {
	if (scope.seriesId === null) return contains(scope.home, ownerRoot);
	if (ownerRoot === scope.home || scope.books.some((b) => b.root === ownerRoot)) return true;
	// Inside `folder`, with no other series' folder or book closer by.
	const under = (folder: string) => contains(folder, ownerRoot)
		&& !scope.foreign.some((f) => f.length > folder.length && contains(f, ownerRoot));
	// A second grid in a folder of the book is part of that book. (Not for a book that lives in the series folder itself: everything sits inside that.)
	if (scope.books.some((b) => b.root !== '' && !contains(b.root, scope.home) && under(b.root))) return true;
	return guests && under(scope.home);
}

/** Does a file belong to this scope? `roots` = every known project folder. */
export function scopeHoldsPath(scope: CodexScope, path: string, roots: readonly string[]): boolean {
	const owner = assignRoot(path, [...roots, scope.home, ...scope.books.map((b) => b.root)]);
	return owner !== null && scopeHoldsRoot(scope, owner);
}

/**
 * The folders whose `Scenes/` make up the manuscript of what is selected: a
 * book is its own folder; a whole series is every one of its books, in the
 * books' order, plus the series folder itself. A series folder that IS one of
 * the books (Book 1's grid sits right in it) counts as that book, unless
 * `whole` asks for the series.
 */
export function manuscriptRoots(projectRoot: string, settings: SeriesSettings, whole = false): string[] {
	const root = clean(projectRoot);
	const scope = codexScopeFor(root, settings);
	if (scope.seriesId === null || root !== scope.home) return [root];
	if (!whole && scope.books.some((b) => b.root === root)) return [root];
	return [...new Set([...scope.books.map((b) => b.root), root])];
}

/**
 * Which chapters and events are part of the book `projectRoot`, by path. Everything
 * inside its folder is, except what belongs to another book kept in there: Book 1
 * can live right in the series folder, with Book 2 in a folder inside it. A
 * series folder that is no book itself, a standalone book and Series mode off:
 * everything inside the folder. A grid Plotverk does not know as a book hides nothing.
 */
export function bookHolds(projectRoot: string, settings: SeriesSettings): (path: string) => boolean {
	const root = clean(projectRoot);
	const scope = codexScopeFor(root, settings);
	if (scope.seriesId === null || !scope.books.some((b) => b.root === root)) return (path) => contains(root, path);
	const inside = [...scope.foreign, ...scope.books.map((b) => b.root)].filter((f) => f !== root && contains(root, f));
	return (path) => contains(root, path) && !inside.some((f) => contains(f, path));
}

/** The folder a new sheet of `kind` made in `projectRoot` is saved under. */
export function newSheetRoot(projectRoot: string, kind: string, settings: SeriesSettings): string {
	return staysWithBook(kind) ? projectRoot : codexScopeFor(projectRoot, settings).home;
}

/** Where a sheet lives, for the small label two sheets with the same name get. */
export type SheetPlace = { in: 'series' } | { in: 'book'; name: string };

export function placeOfSheet(scope: CodexScope, path: string, roots: readonly string[]): SheetPlace {
	const owner = assignRoot(path, [...roots, scope.home, ...scope.books.map((b) => b.root)]) ?? '';
	if (scope.seriesId !== null && owner === scope.home) return { in: 'series' };
	const book = scope.books.find((b) => b.root === owner);
	return { in: 'book', name: book?.name ?? owner.split('/').pop() ?? '' };
}

/** The names that occur more than once in a list (compared without capitals). */
export function repeatedNames(names: readonly string[]): Set<string> {
	const seen = new Set<string>();
	const twice = new Set<string>();
	for (const n of names) {
		const key = n.toLowerCase();
		if (seen.has(key)) twice.add(key);
		seen.add(key);
	}
	return twice;
}

// ─── The live settings ───────────────────────────────────────────────────────

let live: () => SeriesSettings = () => ({});

/** Called once by the plugin, so pickers and sheet creation read the current series. */
export function configureSeriesScope(settings: () => SeriesSettings): void {
	live = settings;
}

export function liveSeriesSettings(): SeriesSettings {
	return live();
}

/** Every registered series folder: a project folder even without a grid of its own. */
export function seriesFolders(settings: SeriesSettings): string[] {
	return Object.values(settings.seriesRegistry ?? {}).map((s) => clean(s.rootPath)).filter(Boolean);
}

/**
 * Tidy the series folders as saved: slashes, and capitals as they are on disk
 * (`realCase`). Every comparison in the plugin is letter by letter, and new
 * sheets are saved there. A bare "/" is left alone. True when something changed.
 * `onMove` runs first: to-dos, goals and streaks are kept under the old spelling.
 */
export function tidySeriesFolders(
	settings: SeriesSettings, realCase: (path: string) => string = (p) => p, onMove?: (from: string, to: string) => void,
): boolean {
	let changed = false;
	for (const s of Object.values(settings.seriesRegistry ?? {})) {
		const tidy = typeof s?.rootPath === 'string' ? clean(s.rootPath) : '';
		if (!tidy) continue;
		const real = realCase(tidy);
		if (real === s.rootPath) continue;
		onMove?.(s.rootPath, real);
		s.rootPath = real;
		changed = true;
	}
	return changed;
}

/**
 * The registry without books whose folder was taken over by another story: the
 * registered grid is gone and an unregistered one sits there now. Settings
 * shows that story as standalone, so it is. A grid that is only missing (a
 * sync still running) keeps its book.
 */
export function withoutReplacedBooks(settings: SeriesSettings, exists: (path: string) => boolean, gridPaths: () => string[]): SeriesSettings {
	const books = Object.entries(settings.bookRegistry ?? {});
	const missing = books.filter(([, b]) => b.gridPath && !exists(b.gridPath));
	if (missing.length === 0) return settings;
	const known = new Set(books.map(([, b]) => b.gridPath));
	const taken = new Set(gridPaths().filter((p) => !known.has(p)).map(folderOf));
	const gone = new Set(missing.filter(([, b]) => taken.has(folderOf(b.gridPath))).map(([id]) => id));
	return gone.size === 0 ? settings : { ...settings, bookRegistry: Object.fromEntries(books.filter(([id]) => !gone.has(id))) };
}
