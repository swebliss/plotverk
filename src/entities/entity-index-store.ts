import { App, TAbstractFile, TFile, TFolder } from 'obsidian';
import { EntityKind } from './entity-kinds';
import { EntityInfo, extractEntityInfo, projectRoots } from './entity-manager';
import {
	EntityIndexData,
	IndexedEntity,
	assignRoot,
	buildIndexData,
	listFromIndex,
	listWhere,
	removeEntityByPath,
	upsertEntity,
} from './entity-index';
import { CodexScope, bookHolds, codexScopeAround, codexScopeFor, liveSeriesSettings, scopeHoldsPath, scopeHoldsRoot, seriesFolders } from './series-scope';
import { BookReach, scopeToBook } from '../refs/project-scope';

/**
 * Live, plugin-owned wrapper around the pure entity index (F2 of the
 * worldbuilder spine). Built once off `metadataCache`, then patched
 * incrementally from vault/metadata events so reads never rescan the vault.
 *
 * The set of project roots is derived from `.storygrid` files; any event that
 * could change that set (a `.storygrid` create/delete/rename, or any folder
 * move) triggers a full rebuild, since reparenting can change which project an
 * entity belongs to. Ordinary markdown edits patch a single bucket.
 */
export class EntityIndex {
	private data: EntityIndexData = new Map();
	private roots: string[] = [];
	/** The series folders the index was last built with; null before the first build. */
	private builtSeries: string | null = null;
	/** Told when the index built itself again (a series changed), so what is built on top of it follows. */
	onRebuilt: (() => void) | null = null;

	constructor(private app: App) {}

	/** Full rebuild from the metadata cache. Cheap relative to per-render scans. */
	rebuild(): void {
		this.roots = this.collectRoots();
		this.builtSeries = this.seriesKey();
		const entities: IndexedEntity[] = [];
		for (const file of this.app.vault.getMarkdownFiles()) {
			const entity = extractEntityInfo(this.app, file, this.roots);
			if (entity) entities.push(entity);
		}
		this.data = buildIndexData(entities);
	}

	/** Read a kind's entities for a project — no scan, no file reads. */
	list(rootPath: string, kind: EntityKind): EntityInfo[] {
		this.keepCurrent();
		return listFromIndex(this.data, rootPath, kind);
	}

	/** The chapters or events of one book, without those of another book kept in its folder (see `bookHolds`). */
	listOwn(rootPath: string, kind: EntityKind): EntityInfo[] {
		const ownNote = bookHolds(rootPath, liveSeriesSettings());
		return this.list(rootPath, kind).filter((e) => ownNote(e.file.path));
	}

	/**
	 * A kind's entities in the Codex a project uses. For a book in a series (or
	 * the series itself) that is the ONE shared Codex: the series folder and
	 * every book of the series. For any other project the same as `list`.
	 * Asked for the series folder itself, it also shows an unregistered story
	 * kept inside it, as the Codex and the maps always did.
	 */
	listShared(rootPath: string, kind: EntityKind): EntityInfo[] {
		this.keepCurrent();
		const scope = this.scopeFor(rootPath);
		return listWhere(this.data, kind, (r) => scopeHoldsRoot(scope, r, scope.home === rootPath));
	}

	/** Every entity of every kind in the Codex a project uses (the series' shared one for a book in a series). */
	allShared(rootPath: string): EntityInfo[] {
		this.keepCurrent();
		const scope = this.scopeFor(rootPath);
		const out: EntityInfo[] = [];
		for (const [r, byKind] of this.data) {
			if (scopeHoldsRoot(scope, r, scope.home === rootPath)) for (const list of byKind.values()) out.push(...list);
		}
		return out;
	}

	/** The Codex scope of a project folder (see `series-scope.ts`). */
	scopeFor(rootPath: string): CodexScope {
		return codexScopeFor(rootPath, liveSeriesSettings());
	}

	/** Do files at `path` belong to the Codex scope of the project `rootPath`? */
	inScope(rootPath: string, path: string): boolean {
		return scopeHoldsPath(this.scopeFor(rootPath), path, this.collectRoots());
	}

	/** Could a change at `path` (a file or a folder) show in a view on `rootPath`? */
	touchesScope(rootPath: string, path: string): boolean {
		const scope = this.scopeFor(rootPath);
		return scope.vaultRootBook || scope.folders.some((f) =>
			f === '' || path === f || path.startsWith(`${f}/`) || f.startsWith(`${path}/`));
	}

	/**
	 * Narrow a list to what belongs with a note: the whole series for a book in
	 * a series, else its own book (see `refs/project-scope.ts`). The one rule
	 * for the @ picker, the mention scan, setups and the writing coach.
	 */
	narrowTo<T>(items: readonly T[], notePath: string, describe: (item: T) => { path: string; kind: string }): T[] {
		const roots = this.collectRoots();
		const owner = assignRoot(notePath, roots);
		const scope = owner === null ? null : codexScopeAround(owner, roots, liveSeriesSettings());
		const inSeries = scope && scope.seriesId !== null ? (path: string) => scopeHoldsPath(scope, path, roots) : null;
		const kept = scopeToBook(items, notePath, describe, inSeries, this.bookReach(owner, roots, inSeries));
		if (!scope || scope.seriesId === null) return kept;
		// A second grid inside a book: that book comes right after its own folder.
		const book = owner !== null && !scope.books.some((b) => b.root === owner)
			? assignRoot(owner, scope.books.map((b) => b.root).filter((b) => b !== '' && b !== scope.home)) : null;
		// The note's own book first, then the series, then the other books: of two entries with one name, the nearest is offered first.
		const rank = (item: T) => {
			const r = assignRoot(describe(item).path, roots);
			return r === owner ? 0 : r === book ? 1 : r === scope.home ? 2 : 3;
		};
		return kept.map((item) => ({ item, at: rank(item) })).sort((a, b) => a.at - b.at).map((x) => x.item);
	}

	/**
	 * What a note in the project `owner` may see besides its own Codex: a project
	 * folder around it counts (a shared Codex further up, with Series mode off),
	 * another story next to it never does, nor a series this project is not a book
	 * of. Null for a note outside every project, or in one at the top of the vault:
	 * that one's Codex shows the whole vault too.
	 */
	private bookReach(owner: string | null, roots: readonly string[], inSeries: ((path: string) => boolean) | null): BookReach | null {
		if (!owner) return null;
		const around = roots.filter((r) => r !== '' && owner.startsWith(`${r}/`) && this.scopeFor(r).seriesId === null);
		const topOfVault = this.scopeFor('').seriesId === null;
		return {
			holds: inSeries ?? ((path) => path.startsWith(`${owner}/`)),
			around: (path) => around.some((r) => path.startsWith(`${r}/`)) || (topOfVault && assignRoot(path, roots) === ''),
		};
	}

	/** The Codex entries that belong with a note (see `narrowTo`). */
	entriesFor(notePath: string): EntityInfo[] {
		return this.narrowTo(this.getAllEntities(), notePath, (e) => ({ path: e.file.path, kind: e.kind }));
	}

	/**
	 * The project a vault path belongs to (the deepest root holding it), or
	 * null. Reads the roots fresh, so it is right even before a rebuild.
	 */
	rootFor(path: string): string | null {
		return assignRoot(path, this.collectRoots());
	}

	/** What one note is in the Codex, read fresh; null when it is no Codex entry. */
	infoOf(file: TFile): EntityInfo | null {
		return extractEntityInfo(this.app, file, this.roots);
	}

	/** Return every indexed entity across all projects and kinds. */
	getAllEntities(): EntityInfo[] {
		this.keepCurrent();
		const result: EntityInfo[] = [];
		for (const byKind of this.data.values()) {
			for (const entities of byKind.values()) {
				result.push(...entities);
			}
		}
		return result;
	}

	// ─── Incremental invalidation ──────────────────────────────────────────────

	handleCreate(file: TAbstractFile): void {
		if (this.needsRebuild(file)) return void this.rebuild();
		this.refreshFile(file);
	}

	handleDelete(file: TAbstractFile): void {
		if (file instanceof TFolder || this.isGrid(file.path)) return void this.rebuild();
		removeEntityByPath(this.data, file.path);
	}

	handleRename(file: TAbstractFile, oldPath: string): void {
		// A grid move (either end) or a folder move can reparent entities → rebuild.
		if (file instanceof TFolder || this.isGrid(file.path) || this.isGrid(oldPath)) {
			return void this.rebuild();
		}
		removeEntityByPath(this.data, oldPath);
		this.refreshFile(file);
	}

	/** Fired by `metadataCache.on('changed')` — frontmatter/embeds may have moved. */
	handleChange(file: TFile): void {
		this.refreshFile(file);
	}

	// ─── internals ───────────────────────────────────────────────────────────

	/** A series added, moved or removed in Settings changes the project folders: build again before answering. True when it did. */
	keepCurrent(): boolean {
		if (this.builtSeries === null || this.builtSeries === this.seriesKey()) return false;
		this.rebuild();
		this.onRebuilt?.();
		return true;
	}

	private seriesKey(): string {
		return seriesFolders(liveSeriesSettings()).join('\n');
	}

	/** Re-extract a single markdown file and upsert, or drop it if no longer an entity. */
	private refreshFile(file: TAbstractFile): void {
		if (!(file instanceof TFile) || file.extension !== 'md') return;
		const entity = extractEntityInfo(this.app, file, this.roots);
		if (entity) upsertEntity(this.data, entity);
		else removeEntityByPath(this.data, file.path);
	}

	private needsRebuild(file: TAbstractFile): boolean {
		return file instanceof TFolder || this.isGrid(file.path);
	}

	private isGrid(path: string): boolean {
		return path.endsWith('.storygrid');
	}

	/**
	 * Project roots = folders containing a `.storygrid` file, plus any extra
	 * roots (e.g. series roots that own a shared Codex but no grid of their own).
	 */
	private collectRoots(): string[] {
		return projectRoots(this.app);
	}
}
