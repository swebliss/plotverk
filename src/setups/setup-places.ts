import { App, TFile } from 'obsidian';
import type { GridData, StorygridSettings } from '../grid-data';
import { projectRootFromGridPath } from '../entities/entity-manager';
import { resolveSceneTree, collectDocPaths } from '../utils/scene-tree';
import { codexScopeFor, liveSeriesSettings, manuscriptRoots, scopeHoldsRoot } from '../entities/series-scope';
import type { ReferenceIndex } from '../refs/reference-index';
import { PlaceLookups, chapterNumbers, joinBooks, seriesChapter } from './book-order';
import { SetupIndex } from './setup-index';

/**
 * The live side of setup chapters: the book's scene order, where tags are, and
 * which scene each grid card is linked to. Read-only — it never writes the
 * book order or a grid.
 */

/** The project's scenes in the Writing tab's order (the Dashboard's rule: notes in `<project>/Scenes/`). */
export function orderedScenePaths(app: App, settings: StorygridSettings, root: string, bookId = settings.activeBookId): string[] {
	const scenesPrefix = root ? `${root}/Scenes/` : 'Scenes/';
	let files = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(scenesPrefix));
	// Series Mode: only this book's scenes, as the Writers Panel counts them
	// (outline-view.ts sceneDocsFor) — unstamped scenes count, other books' do not.
	if (settings.isSeriesMode && bookId) {
		files = files.filter((f) => {
			const fm = app.metadataCache.getFileCache(f)?.frontmatter;
			if (!fm?.['storygrid-book-id']) return true;
			return fm['storygrid-book-id'] === bookId;
		});
	}
	const docs = files.map((f) => f.path);
	const dash = settings.dashboard;
	return collectDocPaths(resolveSceneTree(dash?.sceneTree?.[root], dash?.sceneOrder?.[root], docs));
}

export class SetupPlaces {
	private gridCache = new WeakMap<TFile, { mtime: number; size: number; grid: GridData | null }>();

	constructor(
		private app: App,
		private settings: () => StorygridSettings,
		private setupIndex: SetupIndex,
		private referenceIndex: ReferenceIndex,
	) {}

	private async readGrid(file: TFile): Promise<GridData | null> {
		const { mtime, size } = file.stat;
		const hit = this.gridCache.get(file);
		if (hit && hit.mtime === mtime && hit.size === size) return hit.grid;
		let grid: GridData | null = null;
		try {
			const parsed: unknown = JSON.parse(await this.app.vault.cachedRead(file));
			grid = parsed && typeof parsed === 'object' ? (parsed as GridData) : null;
		} catch {
			grid = null;
		}
		this.gridCache.set(file, { mtime, size, grid });
		return grid;
	}

	/** The series book whose grid sits in this folder (the active one when several share it). */
	private bookAt(root: string): string | undefined {
		const { bookRegistry, activeBookId } = this.settings();
		const here = Object.entries(bookRegistry ?? {}).filter(([, b]) => b.gridPath && projectRootFromGridPath(b.gridPath) === root).map(([id]) => id);
		return activeBookId && here.includes(activeBookId) ? activeBookId : here[0];
	}

	/**
	 * Everything needed to turn marks into chapters for one book. Grids are read
	 * (only when changed since the last read); everything else comes from indexes.
	 *
	 * `series`: for the Codex, which a series' books share: the chapters of every
	 * book, each with its book's name. The Dashboard and the setup windows ask for
	 * one book, and only ever count that book's chapters. `whole`: for the
	 * Dashboard with a whole series selected, every book's chapters as one running
	 * list; `placeOf` then says which book and chapter a number is.
	 */
	async lookups(root: string, opts: { series?: boolean; whole?: boolean } = {}): Promise<PlaceLookups & {
		orderedPaths: string[]; placeOf?: (n: number) => { book: string; chapter: number } | null;
	}> {
		const settings = this.settings();
		const scope = codexScopeFor(root, liveSeriesSettings());
		const roots = opts.whole ? manuscriptRoots(root, liveSeriesSettings()) : [root];
		const joined = roots.length < 2 ? null : joinBooks(roots.map((r) => ({
			name: scope.books.find((b) => b.root === r)?.name ?? scope.seriesName,
			// Chapters kept in the series folder itself belong to no book: all of them count.
			paths: orderedScenePaths(this.app, settings, r, this.bookAt(r) ?? ''),
		})));
		const orderedPaths = joined?.orderedPaths ?? orderedScenePaths(this.app, settings, root, this.bookAt(root) ?? settings.activeBookId);
		let chapters = chapterNumbers(orderedPaths);
		let books: string[] | undefined;
		if (opts.series && scope.seriesId !== null && scope.books.length > 0) {
			chapters = new Map();
			scope.books.forEach((book, i) => {
				const own = chapterNumbers(orderedScenePaths(this.app, settings, book.root, this.bookAt(book.root)));
				for (const [path, n] of own) if (!chapters.has(path)) chapters.set(path, scope.books.length > 1 ? seriesChapter(i, n) : n);
			});
			if (scope.books.length > 1) books = scope.books.map((b) => b.name);
		}
		const cards = new Map<string, string>();
		const grids = new Map<string, string>();
		// Every grid in the vault: a card id is only meaningful with its grid id,
		// and a series may keep grids in more than one book.
		for (const file of this.app.vault.getFiles()) {
			if (file.extension !== 'storygrid') continue;
			const gridRoot = projectRootFromGridPath(file.path);
			const inBook = !root || file.path.startsWith(root + '/') || root.startsWith(gridRoot + '/')
				|| (scope.seriesId !== null && scopeHoldsRoot(scope, gridRoot));
			if (!inBook) continue;
			const grid = await this.readGrid(file);
			if (!grid?.id) continue;
			if (!grids.has(grid.id)) grids.set(grid.id, file.path);
			for (const card of grid.cards ?? []) {
				if (card.linkedDocPath) cards.set(`${grid.id}/${card.id}`, card.linkedDocPath);
			}
		}
		return {
			orderedPaths,
			...(joined ? { placeOf: joined.placeOf } : {}),
			...(books ? { books } : {}),
			// A paragraph copied into another note: the copy in the book order wins.
			anchorPath: (anchor) => this.setupIndex.placeOf(anchor, (p) => chapters.get(p) ?? null)?.path ?? null,
			cardScene: (gridId, cardId) => cards.get(`${gridId}/${cardId}`) ?? null,
			entityScenes: (entityId) => this.referenceIndex.getEntityScenes(entityId),
			chapterOf: (path) => chapters.get(path) ?? null,
			gridPath: (gridId) => grids.get(gridId) ?? null,
		};
	}
}
