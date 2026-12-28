import { App, Notice, TFile } from 'obsidian';
import { CharacterField, StorygridSettings } from '../grid-data';
import { EntityKind, getKindSpec, hasKind, getCodexKindOrder } from './entity-kinds';
import { t, hasKey } from '../i18n';
import { createEntitySheet } from './entity-write';
import { parseParentRef } from './entity-tree';
import { PLOTVERK_INTERNAL_KEYS } from './field-types';
import { assignRoot, type IndexedEntity } from './entity-index';
import {
	CodexScope, codexScopeAround, codexScopeFor, liveSeriesSettings, newSheetRoot, placeOfSheet, repeatedNames, scopeHoldsPath, seriesFolders, staysWithBook,
	bookHolds,
} from './series-scope';

export { buildEntityDocument } from './entity-doc';

/**
 * Shared logic for creating and discovering worldbuilding entity documents.
 * Used by both the grid view and the Codex view.
 */

export interface StoryProject {
	/** Display name — the grid's name, falling back to the folder name */
	name: string;
	/** Vault path of the project root folder ('' = vault root) */
	rootPath: string;
	/** The .storygrid files that live in this project */
	gridFiles: TFile[];
}

export interface EntityInfo {
	file: TFile;
	kind: EntityKind;
	name: string;
	/** Frontmatter key/value pairs (excluding storygrid-type) for the gallery preview */
	facts: Array<{ key: string; value: string }>;
	/** First embedded image path, if any */
	imagePath: string | null;
	/** Name of the parent entity (`storygrid-parent` frontmatter), if nested */
	parent: string | null;
	/** Stable identity ID (`storygrid-id` frontmatter). Null on legacy files until stamped. */
	entityId: string | null;
}

// ─── Project discovery ───────────────────────────────────────────────────────

/** Project root = the folder containing the .storygrid file. */
export function projectRootFromGridPath(gridFilePath: string): string {
	const idx = gridFilePath.lastIndexOf('/');
	return idx === -1 ? '' : gridFilePath.slice(0, idx);
}

/** Every project folder: the folders holding a `.storygrid`, plus the series folders (a shared Codex may have no grid of its own). */
export function projectRoots(app: App): string[] {
	const roots = new Set<string>(seriesFolders(liveSeriesSettings()));
	for (const file of app.vault.getFiles()) {
		if (file.extension === 'storygrid') roots.add(projectRootFromGridPath(file.path));
	}
	return [...roots];
}

/** Find every story project in the vault, grouped by project root folder. */
export function findProjects(app: App): StoryProject[] {
	const byRoot = new Map<string, StoryProject>();
	for (const file of app.vault.getFiles()) {
		if (file.extension !== 'storygrid') continue;
		const rootPath = projectRootFromGridPath(file.path);
		const existing = byRoot.get(rootPath);
		if (existing) {
			existing.gridFiles.push(file);
		} else {
			const folderName = rootPath.split('/').pop() || 'Vault';
			byRoot.set(rootPath, { name: folderName, rootPath, gridFiles: [file] });
		}
	}
	return [...byRoot.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Compute the Codex scope list — what appears in the Codex project switcher.
 *
 * In series mode: one scope per series (rootPath = series root, gridFiles =
 * all books in that series), plus any standalone grids not belonging to any
 * series. Series are fully isolated — their books' grids are grouped under the
 * series, never shown separately.
 *
 * Outside series mode: identical to `findProjects()`.
 */
export function findCodexScopes(app: App, settings: StorygridSettings): StoryProject[] {
	if (!settings.isSeriesMode) return findProjects(app);

	const seriesRegistry = settings.seriesRegistry ?? {};
	const bookRegistry = settings.bookRegistry ?? {};

	// Build a fast set of book gridPaths that belong to a series
	const bookGridPaths = new Set<string>();
	for (const book of Object.values(bookRegistry)) {
		if (book.gridPath) bookGridPaths.add(book.gridPath);
	}

	// One scope per series, collecting grids from all its books
	const scopes: StoryProject[] = [];
	for (const [sid, series] of Object.entries(seriesRegistry)) {
		const booksInSeries = Object.values(bookRegistry).filter((b) => b.seriesId === sid);
		const gridFiles: TFile[] = [];
		for (const book of booksInSeries) {
			if (!book.gridPath) continue;
			const f = app.vault.getAbstractFileByPath(book.gridPath);
			if (f instanceof TFile) gridFiles.push(f);
		}
		// A series whose books have all been deleted would otherwise linger as a
		// phantom scope — selectable in the Codex, and matched by a stale
		// activeProjectRoot — while the Dashboard (which resolves against real
		// files) shows a different project. Skip it rather than pruning the
		// registry here: a synced vault can have files temporarily missing, and
		// hiding an empty scope is reversible where deleting the entry is not.
		if (gridFiles.length === 0) continue;
		scopes.push({ name: series.name, rootPath: series.rootPath, gridFiles });
	}

	// Standalone grids not claimed by any series
	for (const file of app.vault.getFiles()) {
		if (file.extension !== 'storygrid') continue;
		if (bookGridPaths.has(file.path)) continue;
		const rootPath = projectRootFromGridPath(file.path);
		const existing = scopes.find((s) => s.rootPath === rootPath);
		if (existing) {
			existing.gridFiles.push(file);
		} else {
			const folderName = rootPath.split('/').pop() || 'Vault';
			scopes.push({ name: folderName, rootPath, gridFiles: [file] });
		}
	}

	return scopes.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every selectable focus scope: series scopes (rootPath = series root, grids =
 * all books' grids plus any series-level arc grid) AND individual project roots
 * (books + standalones). Used by Dashboard/History so both "entire series" and
 * single-book focuses resolve. Outside series mode: identical to `findProjects()`.
 */
export function findFocusScopes(app: App, settings: StorygridSettings): StoryProject[] {
	const scopes = findCodexScopes(app, settings);
	// A series whose Book 1 sits in the series folder itself: on the Dashboard and
	// History that folder IS Book 1, so count only the grids that live there —
	// otherwise its entry mixed every book's cards while the Writers Panel showed
	// Book 1 alone. Series with no book at the root keep their all-books scope.
	if (settings.isSeriesMode) {
		const bookPaths = new Set(Object.values(settings.bookRegistry ?? {})
			.map((b) => b.gridPath).filter((p): p is string => !!p));
		for (const scope of scopes) {
			const atRoot = scope.gridFiles.filter((f) => projectRootFromGridPath(f.path) === scope.rootPath);
			if (atRoot.some((f) => bookPaths.has(f.path))) scope.gridFiles = atRoot;
		}
	}
	for (const p of findProjects(app)) {
		if (!scopes.some((s) => s.rootPath === p.rootPath)) scopes.push(p);
	}
	return scopes.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Worldbuilding entities live under a `Codex/` subfolder; scenes (the manuscript
 * itself) stay at the project's top level alongside the grid.
 */
export const CODEX_FOLDER = 'Codex';

/** Folder where entities of `kind` live for a given project root. */
export function entityFolderPath(projectRoot: string, kind: EntityKind): string {
	const folderName = getKindSpec(kind).folderName;
	const rel = kind === 'scene' ? folderName : `${CODEX_FOLDER}/${folderName}`;
	return projectRoot ? `${projectRoot}/${rel}` : rel;
}

/** Create a folder and any missing folder above it. */
export async function ensureFolderPath(app: App, folder: string): Promise<void> {
	let path = '';
	for (const part of folder.split('/').filter(Boolean)) {
		path = path ? `${path}/${part}` : part;
		if (app.vault.getAbstractFileByPath(path)) continue;
		await app.vault.createFolder(path);
	}
}

/**
 * The folder of `kind` in the grid's OWN project, worked out from the grid's
 * path alone (never "the project most recently created"). For scenes; world
 * sheets of a book in a series go to the series: see `newSheetPlace`.
 */
export function entityFolderForGrid(gridFilePath: string | null, kind: EntityKind): string {
	return entityFolderPath(gridFilePath ? projectRootFromGridPath(gridFilePath) : '', kind);
}

// ─── Entity discovery ────────────────────────────────────────────────────────

const FACT_LIMIT = 3;

/**
 * The kind whose Codex folder holds a note that does not say itself what it is:
 * directly, or in folders the writer made inside it (Codex/Characters/Villains).
 * `root` is the project folder the Codex folder belongs to; null looks in any
 * project's. Scenes are not Codex folders: they are never found here.
 */
export function kindOfCodexFolder(path: string, root: string | null, kinds: readonly EntityKind[] = getCodexKindOrder()): EntityKind | null {
	const dir = `/${path.slice(0, path.lastIndexOf('/') + 1)}`;
	if (!dir.includes(`/${CODEX_FOLDER}/`)) return null;
	let found: EntityKind | null = null;
	let foundAt = -1;
	for (const kind of kinds) {
		if (kind === 'scene') continue;
		const at = root === null
			? dir.lastIndexOf(`/${entityFolderPath('', kind)}/`)
			: dir.startsWith(`/${entityFolderPath(root, kind)}/`) ? 0 : -1;
		// The innermost folder decides; of two kinds with one folder, the first in the list.
		if (at > foundAt) { found = kind; foundAt = at; }
	}
	return found;
}

function kindFromFrontmatter(value: unknown): EntityKind | null {
	return typeof value === 'string' && hasKind(value) ? (value) : null;
}

/**
 * List all entities of a kind inside a project. An entity is any markdown file
 * that either lives in the kind's folder (or a folder inside it) or carries `storygrid-type: <kind>`
 * frontmatter anywhere under the project root.
 *
 * This is the unindexed fallback (one full markdown scan per call). Hot callers
 * should read the shared `EntityIndex` instead — see `entity-index.ts`.
 */
export function listEntities(app: App, projectRoot: string, kind: EntityKind): EntityInfo[] {
	const folder = entityFolderPath(projectRoot, kind);
	const prefix = projectRoot ? `${projectRoot}/` : '';
	const results: EntityInfo[] = [];

	for (const file of app.vault.getMarkdownFiles()) {
		if (projectRoot && !file.path.startsWith(prefix)) continue;
		const cache = app.metadataCache.getFileCache(file);
		const fmKind = kindFromFrontmatter(cache?.frontmatter?.['storygrid-type']);
		const inFolder = file.parent?.path === folder || kindOfCodexFolder(file.path, projectRoot, [kind]) !== null;
		// Frontmatter wins; untyped files count if they sit in the kind's folder
		if (fmKind ? fmKind !== kind : !inFolder) continue;

		results.push(buildEntityInfo(app, file, kind, cache));
	}

	return results.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The sheets of a kind a book can use, for pickers: the whole series' shared
 * Codex for a book in a series (the series folder and every book of it), else
 * the project's own. Scenes stay per book, so a picker never fills with the
 * chapters of other books.
 */
export function listSharedEntities(app: App, projectRoot: string, kind: EntityKind): EntityInfo[] {
	return listSharedEntitiesOf(app, projectRoot, [kind]);
}

/** The same for many kinds at once, each sheet once: a picker over the whole Codex goes through the vault one time, not once per kind. */
export function listSharedEntitiesOf(app: App, projectRoot: string, kinds: readonly EntityKind[]): EntityInfo[] {
	const results: EntityInfo[] = [];
	if (kinds.includes('scene')) {
		const ownNote = bookHolds(projectRoot, liveSeriesSettings());
		results.push(...listEntities(app, projectRoot, 'scene').filter((e) => ownNote(e.file.path)));
	}
	const wanted = new Set(kinds.filter((k) => k !== 'scene'));
	if (wanted.size > 0) {
		const scope = codexScopeFor(projectRoot, liveSeriesSettings());
		const roots = scope.seriesId === null ? [] : projectRoots(app);
		const prefix = projectRoot ? `${projectRoot}/` : '';
		const wantedKinds = [...wanted];
		for (const file of app.vault.getMarkdownFiles()) {
			let root: string | null = projectRoot;
			if (scope.seriesId === null) {
				if (!file.path.startsWith(prefix)) continue;
			} else {
				if (!scopeHoldsPath(scope, file.path, roots)) continue;
				root = assignRoot(file.path, roots);
				if (root === null) continue;
			}
			const cache = app.metadataCache.getFileCache(file);
			const fmKind = kindFromFrontmatter(cache?.frontmatter?.['storygrid-type']);
			const kind = fmKind ? (wanted.has(fmKind) ? fmKind : null) : kindOfCodexFolder(file.path, root, wantedKinds);
			if (kind !== null) results.push(buildEntityInfo(app, file, kind, cache));
		}
	}
	return results.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The small "where it lives" label for sheets in a list that share a name: the
 * series, or the book's own name. Empty for every sheet whose name is unique,
 * and outside a series.
 */
export function sheetPlaceLabels(app: App, projectRoot: string, entries: readonly Pick<EntityInfo, 'name' | 'file'>[]): Map<string, string> {
	const out = new Map<string, string>();
	const twice = repeatedNames(entries.map((e) => e.name));
	if (twice.size === 0) return out;
	const roots = projectRoots(app);
	const scope: CodexScope = codexScopeAround(projectRoot, roots, liveSeriesSettings());
	if (scope.seriesId === null) return out;
	for (const e of entries) {
		if (!twice.has(e.name.toLowerCase())) continue;
		const place = placeOfSheet(scope, e.file.path, roots);
		out.set(e.file.path, place.in === 'series' ? t('series.place.series') : place.name);
	}
	return out;
}

/**
 * Does this file name belong to sheets in more than one place of a series (the
 * series folder and a book, or two books)? A link by name alone, as
 * relationships and event people are stored, can then open the wrong one.
 * Always false outside a series.
 */
export function nameSharedInSeries(app: App, projectRoot: string | null | undefined, basename: string): boolean {
	if (projectRoot === null || projectRoot === undefined) return false;
	const roots = projectRoots(app);
	const scope = codexScopeAround(projectRoot, roots, liveSeriesSettings());
	if (scope.seriesId === null) return false;
	const wanted = basename.toLowerCase();
	const places = new Set<string | null>();
	for (const f of app.vault.getMarkdownFiles()) {
		if (f.basename.toLowerCase() !== wanted || !scopeHoldsPath(scope, f.path, roots)) continue;
		// Its own word first, also one the registry does not know; then the Codex folder a note made by hand sits in.
		const kind: unknown = app.metadataCache.getFileCache(f)?.frontmatter?.['storygrid-type'] || kindInProject(app, f, roots);
		// A chapter called "Erik" is no second Erik: only sheets the whole series shares count.
		if (typeof kind === 'string' && kind && !staysWithBook(kind)) places.add(assignRoot(f.path, roots));
	}
	return places.size > 1;
}

/** Say so when a picked entry's name is not its own: the link is stored by name. */
export function warnSharedName(app: App, projectRoot: string | null | undefined, file: TFile): void {
	if (nameSharedInSeries(app, projectRoot, file.basename)) new Notice(t('series.notice.sharedNamePick', { name: file.basename }), 10000);
}

/**
 * Determine which entity kind a file represents, for the project root it lives
 * under. Frontmatter `storygrid-type` wins; otherwise the file counts as the
 * kind whose folder is its direct parent. Returns null for non-entity files.
 */
function detectKind(
	app: App,
	file: TFile,
	root: string,
	cache: ReturnType<App['metadataCache']['getFileCache']>
): EntityKind | null {
	const fmKind = kindFromFrontmatter(cache?.frontmatter?.['storygrid-type']);
	if (fmKind) return fmKind;
	return kindOfCodexFolder(file.path, root);
}

/**
 * The kind a sheet counts as when its own text does not name a registered one:
 * the kind whose folder it sits in (under any project root). Null when neither
 * says — callers show such a sheet as a plain entry, never as a Character.
 */
export function kindForFile(app: App, file: TFile): EntityKind | null {
	const fmKind = kindFromFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter?.['storygrid-type']);
	if (fmKind) return fmKind;
	return kindOfCodexFolder(file.path, null);
}

/**
 * The same, but only a project's own Codex folder counts: a note in an old copy
 * (`Novel/Old draft/Codex/…`) is in no Codex, so nothing is drawn from it or
 * written into it. `roots` = every known project folder, when the caller has them.
 */
export function kindInProject(app: App, file: TFile, roots?: readonly string[]): EntityKind | null {
	const fmKind = kindFromFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter?.['storygrid-type']);
	if (fmKind || !`/${file.path}`.includes(`/${CODEX_FOLDER}/`)) return fmKind;
	const root = assignRoot(file.path, roots ?? projectRoots(app));
	return root === null ? null : kindOfCodexFolder(file.path, root);
}

/**
 * Build the gallery `EntityInfo` (facts/image/parent) for a known kind+file.
 * Shared by `listEntities` and the index extractor so both stay in lockstep.
 */
function buildEntityInfo(
	app: App,
	file: TFile,
	kind: EntityKind,
	cache: ReturnType<App['metadataCache']['getFileCache']>
): EntityInfo {
	const facts: Array<{ key: string; value: string }> = [];
	const fm = cache?.frontmatter ?? {};
	const parent = parseParentRef(fm['storygrid-parent']);
	for (const [key, raw] of Object.entries(fm)) {
		if (PLOTVERK_INTERNAL_KEYS.has(key) || key === 'tags' || key === 'position') continue;
		// Internal/styling frontmatter is never a story fact
		if (key === 'cssclasses' || key === 'cssclass' || key === 'aliases') continue;
		if (facts.length >= FACT_LIMIT) break;
		// Show wikilinks as their display text, not raw [[..]] syntax
		const value = String(raw ?? '')
			.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
			.replace(/\[\[([^\]]+)\]\]/g, '$1')
			.trim();
		if (!value || value.includes('\n')) continue;
		// Skip the redundant name fact (it equals the file name)
		if (['full-name', 'name', 'title'].includes(key) && value === file.basename) continue;
		facts.push({ key: prettifyKey(key), value });
	}

	const firstEmbed = cache?.embeds?.find((e) => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(e.link));
	const imagePath = firstEmbed
		? app.metadataCache.getFirstLinkpathDest(firstEmbed.link, file.path)?.path ?? null
		: null;

	const entityId = typeof fm['storygrid-id'] === 'string' && fm['storygrid-id'].length > 0
		? fm['storygrid-id']
		: null;

	return { file, kind, name: file.basename, facts, imagePath, parent, entityId };
}

/**
 * Extract a single file's entity record for the shared index, tagged with the
 * project root it belongs to (the deepest project containing it). Returns null
 * if the file is not an entity or sits under no known project. Reads only the
 * metadata cache — never the file body.
 */
export function extractEntityInfo(
	app: App,
	file: TFile,
	roots: readonly string[]
): IndexedEntity | null {
	const root = assignRoot(file.path, roots);
	if (root === null) return null;
	const cache = app.metadataCache.getFileCache(file);
	const kind = detectKind(app, file, root, cache);
	if (!kind) return null;
	return { ...buildEntityInfo(app, file, kind, cache), rootPath: root };
}

function prettifyKey(key: string): string {
	return key.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// ─── Entity document creation ────────────────────────────────────────────────

/**
 * The filename a blank-named entity of this kind gets.
 *
 * The kind registry is deliberately Obsidian-free and its `defaultName` is English. This
 * is the one place that layers a translation over it, so the Codex and the Plot Grid — which
 * build their file paths separately — cannot end up naming the same blank entity two
 * different things in the same vault. Kinds with no `entity.default.<kind>` string fall
 * back to the registry, so partial locale coverage stays consistent rather than divergent.
 */
export function localizedDefaultName(kind: EntityKind): string {
	const key = `entity.default.${kind}`;
	return hasKey(key) ? t(key) : getKindSpec(kind).defaultName;
}

/**
 * The sheets of `kind` elsewhere in the series that already carry this file
 * name. In one shared Codex two characters called Sarah would make `[[Sarah]]`
 * point at either, whichever folder each was saved in. Always empty outside a
 * series, and for scenes, events and research, which belong to their own book.
 */
export function sameNameInSeries(app: App, projectRoot: string, kind: EntityKind, sheetName: string): TFile[] {
	if (staysWithBook(kind) || codexScopeFor(projectRoot, liveSeriesSettings()).seriesId === null) return [];
	const wanted = sheetName.toLowerCase();
	return listSharedEntities(app, projectRoot, kind).map((e) => e.file).filter((f) => f.basename.toLowerCase() === wanted);
}

/**
 * Where a new sheet will be saved, and under which file name: the series'
 * shared Codex for a character, place or other world sheet of a book in a
 * series, the book's own folder for the rest; "Name", else "Name 2", "Name 3".
 * The sheet editor asks the same question to place pictures before the save.
 */
export function newSheetPlace(
	app: App, projectRoot: string, kind: EntityKind, name: string,
): { root: string; folder: string; sheetName: string; path: string } {
	const root = newSheetRoot(projectRoot, kind, liveSeriesSettings());
	const folder = entityFolderPath(root, kind);
	const safeName = name.trim().replace(/[\\/:*?"<>|#^[\]]/g, '-') || localizedDefaultName(kind);
	const taken = (n: string) => !!app.vault.getAbstractFileByPath(`${folder}/${n}.md`)
		|| sameNameInSeries(app, projectRoot, kind, n).length > 0;
	let sheetName = safeName;
	for (let n = 2; taken(sheetName); n++) sheetName = `${safeName} ${n}`;
	return { root, folder, sheetName, path: `${folder}/${sheetName}.md` };
}

/**
 * Create the entity document on disk: in the place `newSheetPlace` gives,
 * creating the folder if needed. The one way every screen makes a sheet.
 */
export async function createEntityFile(
	app: App,
	projectRoot: string,
	kind: EntityKind,
	name: string,
	fields: CharacterField[],
	aliases?: string[],
	cleanSlate?: boolean
): Promise<TFile> {
	const { folder, path } = newSheetPlace(app, projectRoot, kind, name);
	await ensureFolderPath(app, folder);
	return createEntitySheet(app, path, kind, name, fields, { aliases, cleanSlate });
}
