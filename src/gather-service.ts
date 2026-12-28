import { App, Notice, TFile, TFolder } from 'obsidian';
import type { StorygridSettings } from './grid-data';
import { kindForFile, projectRoots } from './entities/entity-manager';
import { assignRoot } from './entities/entity-index';
import { CodexScope, codexScopeFor, liveSeriesSettings, staysWithBook } from './entities/series-scope';
import { ensureFolder, existsIgnoringCase, imageFolderForSheet, resolveCase } from './entities/sheet-images';
import {
	FINAL_UNDO_STAYS, GatherMove, GatherPlan, GatherSheet, GatheredSheet, UndoPlan, folderOfPath, planGather, planUngather,
} from './entities/gather-plan';
import { GatherRecord, addGather, cleanGathers, findGather } from './utils/gather-records';
import { writeProjectMirror } from './utils/project-data-store';
import { plotverkEvents } from './utils/plotverk-events';
import { isFromNewerPlotverk, isWholeGrid, isWholeTimeline } from './utils/write-guard';
import { ensureFolderPath, ensureSafetyFolder } from './utils/safety-folder';
import { GATHER_BACKUPS_DIR, isSafetyNetPath, joinVaultPath } from './utils/safety-paths';
import { reportError } from './utils/report-error';
import { ensureEntityId } from './setups/setup-store';
import { t } from './i18n';

/** Sheets were gathered or moved back: the Activity history and the Codex redraw. */
export const GATHER_EVENT = 'storygrid:gathered';

/** What stops a gather until the writer changes an Obsidian setting. */
export type GatherBlock = 'linkFormat' | 'linkUpdates' | 'reading';

export interface GatherPreview extends GatherPlan {
	scope: CodexScope;
	blocks: GatherBlock[];
}

export interface GatherResult {
	moved: number;
	/** Why it stopped early, if it did. */
	stopped: string | null;
	/** Grids and timelines that still name an old place. */
	behind: string[];
	/** Sheets left where they are because their properties can't be read. */
	skipped: string[];
	/** The record that Undo needs, when something moved. */
	id: string | null;
	/** Where the sheets are now, and their safety copies. */
	folder?: string;
	backup?: string;
}

/** What a series keeps in its books' own folders. */
export interface SeriesSplit {
	/** All of those sheets, and how many of them could move. */
	total: number;
	movable: number;
	books: Array<{ name: string; count: number }>;
}

/** The parts of the plugin this needs. */
export interface GatherHost {
	app: App;
	settings: StorygridSettings;
	saveSettingsQuiet(): Promise<void>;
	/** Pictures, grids and timelines have caught up with every rename so far. */
	renamesSettled(): Promise<void>;
	/** The sheet is open in Plotverk's sheet editor. */
	isSheetOpen(path: string): boolean;
}

/** A grid, timeline or canvas that names some of the sheets asked about by their whole path. */
interface PathFile {
	file: TFile;
	names: Set<string>;
	/** Sheets whose place in this file nobody can update: a newer Plotverk's or damaged file, or a typed link with a folder in it. */
	locks: Set<string>;
}

const quoted = (path: string): string => JSON.stringify(path);

/**
 * Gathers the characters, places and other world sheets that sit in a series'
 * book folders into the series' own Codex. Only ever on the writer's click,
 * with a preview first. Safety copies come before the first move, every move
 * goes through Obsidian (so links follow) and is checked, and it stops at the
 * first problem. Undo brings back what is still where the gather put it.
 */
export class GatherService {
	private busy = false;
	/** The Codex asks at every redraw; forgotten as soon as a note or a project changes. */
	private offers = new Map<string, SeriesSplit>();

	constructor(private host: GatherHost) {}

	private get app(): App { return this.host.app; }

	private records(): Record<string, GatherRecord[]> {
		const settings = this.host.settings;
		settings.dashboard ??= { goals: {}, todos: {}, typedWords: {}, streaks: {} };
		return (settings.dashboard.gathers ??= {});
	}

	/** The shared Codex a book or series folder belongs to; null outside a series. */
	scopeFor(root: string): CodexScope | null {
		const scope = codexScopeFor(root, liveSeriesSettings());
		return scope.seriesId === null ? null : scope;
	}

	/** World sheets that sit in a book's own folder instead of the series folder. */
	sheetsInBooks(scope: CodexScope): GatherSheet[] {
		const roots = projectRoots(this.app);
		const books = new Set(scope.books.map((b) => b.root).filter((r) => r !== scope.home));
		const out: GatherSheet[] = [];
		if (books.size === 0) return out;
		for (const file of this.app.vault.getMarkdownFiles()) {
			if (isSafetyNetPath(file.path)) continue;
			const book = assignRoot(file.path, roots);
			if (book === null || !books.has(book)) continue;
			const kind = kindForFile(this.app, file);
			if (kind && !staysWithBook(kind)) out.push({ path: file.path, book, id: this.idOf(file.path) });
		}
		return out;
	}

	/** How many sheets sit in which book of this series, and how many could move: a quick look, without reading grids. The preview has the last word. */
	split(root: string): SeriesSplit {
		const scope = this.scopeFor(root);
		if (!scope) return { total: 0, movable: 0, books: [] };
		const key = JSON.stringify([scope.home, scope.books]);
		const known = this.offers.get(key);
		if (known) return known;
		const sheets = this.sheetsInBooks(scope);
		const books = scope.books
			.map((b) => ({ name: b.name, count: sheets.filter((s) => s.book === b.root).length }))
			.filter((b) => b.count > 0);
		const split = { total: sheets.length, movable: this.countMoves(scope, sheets), books };
		this.offers.set(key, split);
		return split;
	}

	/** The writer has read why sheets sit in the book folders: the long version in the Codex has done its work. */
	markExplained(root: string): void {
		const id = this.scopeFor(root)?.seriesId;
		const { settings } = this.host;
		if (!id || settings.gatherExplained?.includes(id)) return;
		(settings.gatherExplained ??= []).push(id);
		this.host.saveSettingsQuiet().catch(reportError);
	}

	/** What was found, why, what Plotverk does now and what the writer can choose. The same words in the Codex and in the gather window. */
	explanation(root: string): string[] {
		const { total, books } = this.split(root);
		const list = books.map((b) => t('gather.why.inBook', { count: b.count, book: b.name })).join(', ');
		return [
			total === 1 ? t('gather.why.found.one', { book: books[0]?.name ?? '' }) : t('gather.why.found', { count: total, books: list }),
			t('gather.why.because'), t('gather.why.now'), t('gather.why.choice'),
		];
	}

	/** Notes changed: count again next time. */
	forgetOffers(): void {
		this.offers.clear();
	}

	private countMoves(scope: CodexScope, sheets: GatherSheet[]): number {
		if (sheets.length === 0) return 0;
		return planGather({
			home: scope.home,
			books: scope.books.map((b) => b.root),
			sheets,
			notes: this.notes(),
			exists: (p) => existsIgnoringCase(this.app, p),
			isOpen: () => false,
			lockedBy: () => null,
			picturesTaken: () => null,
			linksToTwin: this.linksToTwin(),
		}).moves.length;
	}

	/**
	 * Which name a sheet links to that more than one file has. Obsidian opens the
	 * nearest one, so from another folder the same words could open the other.
	 */
	private linksToTwin(): (path: string) => string | null {
		const count = new Map<string, number>();
		const nameOf = (path: string) => (path.split('/').pop() ?? path).replace(/\.md$/i, '').toLowerCase();
		for (const f of this.app.vault.getFiles()) {
			if (!isSafetyNetPath(f.path)) count.set(nameOf(f.path), (count.get(nameOf(f.path)) ?? 0) + 1);
		}
		return (path) => {
			for (const link of this.linksOf(path)) {
				// A whole path always opens the same file.
				if (link.includes('/') && [link, `${link}.md`].some((p) => this.app.vault.getAbstractFileByPath(p) instanceof TFile)) continue;
				if ((count.get(nameOf(link)) ?? 0) > 1) return link.split('/').pop() ?? link;
			}
			return null;
		};
	}

	/** Every place a note links to, as written, without the heading or the shown words. */
	private linksOf(path: string): string[] {
		const file = this.app.vault.getAbstractFileByPath(path);
		const cache = file instanceof TFile ? this.app.metadataCache.getFileCache(file) : null;
		return [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]
			.map((ref) => ref.link.split('#')[0].split('|')[0].trim()).filter(Boolean);
	}

	/** Every sheet's id, read from the note itself where Obsidian has not read it yet. */
	private async idsOf(paths: readonly string[], sure: ReadonlySet<string>): Promise<Map<string, string>> {
		const out = new Map<string, string>();
		await Promise.all(paths.map(async (path) => {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) return;
			let id: string | null = null;
			if (sure.has(path) || !this.app.metadataCache.getFileCache(file)) {
				const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(await this.app.vault.read(file))?.[1] ?? '';
				id = /^storygrid-id:[ \t]*["']?([^"'\r\n]+?)["']?[ \t]*$/m.exec(block)?.[1] ?? null;
			} else {
				id = this.idOf(path);
			}
			if (id) out.set(path, id);
		}));
		return out;
	}

	private idOf(path: string): string | null {
		const file = this.app.vault.getAbstractFileByPath(path);
		const id: unknown = file instanceof TFile ? this.app.metadataCache.getFileCache(file)?.frontmatter?.['storygrid-id'] : null;
		return typeof id === 'string' && id ? id : null;
	}

	private notes(): string[] {
		return this.app.vault.getMarkdownFiles().map((f) => f.path).filter((p) => !isSafetyNetPath(p));
	}

	/** Every grid, timeline and canvas in the vault, with its text. */
	private async pathFiles(): Promise<Array<{ file: TFile; text: string }>> {
		const files = this.app.vault.getFiles()
			.filter((f) => ['storygrid', 'timeline', 'canvas'].includes(f.extension) && !isSafetyNetPath(f.path));
		return Promise.all(files.map(async (file) => ({ file, text: await this.app.vault.read(file) })));
	}

	/** How a file names a sheet or its pictures: as a stored path (follows a move), or as a link typed into a card (does not). */
	private traces(path: string): { stored: string[]; typed: string[] } {
		const folder = this.pictureFolder(path);
		return {
			stored: [quoted(path), ...(folder ? [`"${folder}/`] : [])],
			typed: [`[[${path.replace(/\.md$/i, '')}`, ...(folder ? [`[[${folder}/`] : [])],
		};
	}

	/** Every grid, timeline and canvas that names one of these sheets or their pictures. */
	private async filesNaming(paths: readonly string[]): Promise<PathFile[]> {
		if (paths.length === 0) return [];
		const traces = paths.map((path) => ({ path, ...this.traces(path) }));
		const out: PathFile[] = [];
		for (const { file, text } of await this.pathFiles()) {
			const typed = traces.filter((x) => x.typed.some((w) => text.includes(w))).map((x) => x.path);
			const names = new Set([...typed, ...traces.filter((x) => x.stored.some((w) => text.includes(w))).map((x) => x.path)]);
			if (names.size === 0) continue;
			// A canvas is Obsidian's own: it updates every link in there.
			const locks = file.extension === 'canvas' ? [] : this.canFollow(file, text) ? typed : names;
			out.push({ file, names, locks: new Set(locks) });
		}
		return out;
	}

	/** Whether Plotverk may update the paths inside this grid or timeline. */
	private canFollow(file: TFile, text: string): boolean {
		try {
			const data = JSON.parse(text) as { version?: unknown };
			return !isFromNewerPlotverk(data?.version) && (file.extension === 'timeline' ? isWholeTimeline(data) : isWholeGrid(data));
		} catch {
			return false;
		}
	}

	private lockedBy(files: readonly PathFile[]): (path: string) => string | null {
		return (path) => files.find((f) => f.locks.has(path))?.file.path ?? null;
	}

	/**
	 * Obsidian rewrites links itself when a file moves. Two of its settings decide
	 * whether every link still works afterwards; both are the writer's to change.
	 */
	private blocksFor(moving: readonly string[], files: readonly PathFile[]): GatherBlock[] {
		const vault = this.app.vault as unknown as { getConfig?: (key: string) => unknown };
		const config = (key: string): unknown => vault.getConfig?.call(this.app.vault, key);
		const blocks: GatherBlock[] = [];
		if (moving.length === 0) return blocks;
		// Without Obsidian's own list of links, nobody can say which ones would break.
		if (this.app.vault.getMarkdownFiles().some((f) => !isSafetyNetPath(f.path) && f.stat.size > 0 && !this.app.metadataCache.getFileCache(f))) return ['reading'];
		// With another format Obsidian would turn [[Name]] into a whole path, and relationships are read by name.
		const format = config('newLinkFormat');
		if (format !== undefined && format !== null && format !== 'shortest') blocks.push('linkFormat');
		if (config('alwaysUpdateLinks') !== true && this.linkedByPath(moving, files)) blocks.push('linkUpdates');
		return blocks;
	}

	/** Does any link name one of these sheets, or a picture of theirs, by its folder? */
	private linkedByPath(moving: readonly string[], files: readonly PathFile[]): boolean {
		if (files.some((f) => f.file.extension === 'canvas' && moving.some((p) => f.names.has(p)))) return true;
		// "../Places/Mill" inside a moving sheet starts from the folder it leaves.
		if (moving.some((p) => this.linksOf(p).some((l) => /^\.{1,2}\//.test(l)))) return true;
		const sheets = new Set(moving);
		const folders = moving.map((p) => this.pictureFolder(p)).filter((f): f is string => f !== null);
		for (const note of this.app.vault.getMarkdownFiles()) {
			const cache = this.app.metadataCache.getFileCache(note);
			for (const ref of [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]) {
				if (!ref.link.includes('/')) continue;
				const dest = this.app.metadataCache.getFirstLinkpathDest(ref.link.split('#')[0].split('|')[0], note.path)?.path;
				if (dest && (sheets.has(dest) || folders.some((f) => dest.startsWith(`${f}/`)))) return true;
			}
		}
		return false;
	}

	/** The sheet's own picture folder, when it has one. */
	private pictureFolder(path: string, sheet = path): string | null {
		const file = this.app.vault.getAbstractFileByPath(sheet);
		if (!(file instanceof TFile)) return null;
		const folder = imageFolderForSheet(this.app, file, path);
		return folder !== null && this.app.vault.getAbstractFileByPath(folder) instanceof TFolder ? folder : null;
	}

	/** What would move, what stays and why. Changes nothing. */
	async preview(root: string): Promise<GatherPreview | null> {
		const scope = this.scopeFor(root);
		if (!scope) return null;
		const sheets = this.sheetsInBooks(scope);
		const files = await this.filesNaming(sheets.map((s) => s.path));
		const plan = planGather({
			home: scope.home,
			books: scope.books.map((b) => b.root),
			sheets,
			notes: this.notes(),
			exists: (p) => existsIgnoringCase(this.app, p),
			isOpen: (p) => this.host.isSheetOpen(p),
			lockedBy: this.lockedBy(files),
			picturesTaken: (sheet, to) => (this.pictureFolder(sheet.path) ? this.pictureFolder(to, sheet.path) : null),
			linksToTwin: this.linksToTwin(),
		});
		// Folders that are there already keep their own spelling.
		plan.moves = plan.moves.map((m) => ({ ...m, to: resolveCase(this.app, m.to) }));
		return { ...plan, scope, blocks: this.blocksFor(plan.moves.map((m) => m.path), files) };
	}

	/** Copies of every file the move can change, and the list of old and new places. Throws when one can't be made. */
	private async backUp(home: string, moves: ReadonlyArray<{ path: string; to: string }>): Promise<string> {
		const now = new Date();
		const pad = (n: number) => String(n).padStart(2, '0');
		const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
		const parent = joinVaultPath(await ensureSafetyFolder(this.app, home), GATHER_BACKUPS_DIR);
		let folder = joinVaultPath(parent, stamp);
		for (let n = 2; existsIgnoringCase(this.app, folder); n++) folder = joinVaultPath(parent, `${stamp} (${n})`);
		await ensureFolderPath(this.app, folder);
		const copy = async (name: string, text: string) => {
			const made = await this.app.vault.create(joinVaultPath(folder, name), text);
			if ((await this.app.vault.read(made)) !== text) throw new Error(made.path);
		};
		await copy('Old and new places.txt', moves.map((m) => `${m.path}\n  -> ${m.to}`).join('\n') + '\n');
		const files = [
			...moves.map((m) => this.app.vault.getAbstractFileByPath(m.path)).filter((f): f is TFile => f instanceof TFile),
			...(await this.filesNaming(moves.map((m) => m.path))).map((f) => f.file),
		];
		let n = 0;
		for (const file of files) {
			// Never .md or .storygrid: a copy must not show up as a second sheet or grid.
			await copy(`${++n} ${file.basename} (${file.extension}).${file.extension === 'md' ? 'txt' : 'json'}`, await this.app.vault.read(file));
		}
		return folder;
	}

	/** Move one file and make sure it arrived. `at`: where it is now, or null when it never left. */
	private async moveOne(from: string, to: string): Promise<{ at: string | null; error: string | null }> {
		let goal = to;
		const arrived = () => this.app.vault.getAbstractFileByPath(goal) instanceof TFile && !this.app.vault.getAbstractFileByPath(from);
		try {
			const file = this.app.vault.getAbstractFileByPath(from);
			if (!(file instanceof TFile)) return { at: null, error: t('gather.error.missing', { path: from }) };
			// The folder may be there by now in other capitals (an earlier sheet made it).
			goal = joinVaultPath(await ensureFolder(this.app, folderOfPath(to)), to.split('/').pop() ?? to);
			if (existsIgnoringCase(this.app, goal)) return { at: null, error: t('gather.error.taken', { path: goal }) };
			await this.app.fileManager.renameFile(file, goal);
			return arrived() ? { at: goal, error: null } : { at: null, error: t('gather.error.notMoved', { path: from }) };
		} catch (err) {
			// It may have arrived all the same (a link update failed after the move): then it counts as moved.
			return { at: arrived() ? goal : null, error: err instanceof Error ? err.message : String(err) };
		}
	}

	private async save(home: string): Promise<void> {
		this.forgetOffers();
		await this.host.saveSettingsQuiet();
		if (this.host.settings.dashboard) await writeProjectMirror(this.app, home, this.host.settings.dashboard);
		plotverkEvents.dispatchEvent(new CustomEvent(GATHER_EVENT));
	}

	/** Grids, timelines and canvases that still name an old place (`old`: `traces` from before the move), after everything caught up. */
	private async stillNaming(old: readonly string[]): Promise<string[]> {
		// An open grid saves a moment after it followed the move.
		for (let i = 0; ; i++) {
			await this.host.renamesSettled();
			const behind = old.length ? (await this.pathFiles()).filter((f) => old.some((w) => f.text.includes(w))).map((f) => f.file.path) : [];
			if (behind.length === 0 || i >= 8) return behind;
			await new Promise((resolve) => window.setTimeout(resolve, 400));
		}
	}

	/** Move the sheets the writer saw in the preview. Anything that changed since stays where it is. */
	async gather(root: string, seen: readonly GatherMove[], onStep?: (n: number, total: number) => void): Promise<GatherResult | null> {
		if (this.busy) {
			new Notice(t('gather.busy'));
			return null;
		}
		this.busy = true;
		try {
			const now = await this.preview(root);
			if (!now || now.blocks.length) return null;
			let moves = now.moves.filter((m) => seen.some((s) => s.path === m.path && s.to === m.to));
			const skipped: string[] = [];
			if (!moves.length) return { moved: 0, stopped: null, behind: [], skipped, id: null };
			const home = now.scope.home;
			// Safety copies first: without them nothing moves.
			let backup: string;
			const ids = new Map<string, string>();
			try {
				backup = await this.backUp(home, moves);
			} catch (err) {
				reportError(err);
				return { moved: 0, stopped: t('gather.error.backup'), behind: [], skipped, id: null };
			}
			// Undo finds a sheet by its id, so one without gets it now. One whose properties are damaged can't: it stays.
			for (const m of moves) {
				const file = this.app.vault.getAbstractFileByPath(m.path);
				if (!(file instanceof TFile)) continue;
				try {
					ids.set(m.path, m.id ?? await ensureEntityId(this.app, file));
				} catch {
					skipped.push(m.name);
				}
			}
			moves = moves.filter((m) => ids.get(m.path));
			if (!moves.length) return { moved: 0, stopped: null, behind: [], skipped, id: null };
			const record: GatherRecord = {
				id: `ga-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
				at: new Date().toISOString(),
				seriesName: now.scope.seriesName,
				items: moves.map((m): GatheredSheet => ({ id: ids.get(m.path) ?? null, name: m.name, book: m.book, from: m.path, to: m.to })),
				count: moves.length,
				backup,
				state: 'applied',
			};
			// Every old and new place is written down before the first move, so a crash halfway can still be undone.
			addGather(this.records(), home, record);
			await this.save(home);

			let moved = 0;
			let stopped: string | null = null;
			const old = moves.map((m) => this.traces(m.path).stored);
			for (const [i, m] of moves.entries()) {
				onStep?.(i + 1, moves.length);
				const { at, error } = await this.moveOne(m.path, m.to);
				if (at) {
					moved++;
					if (record.items[i]) record.items[i].to = at;
				}
				if (error) {
					stopped = error;
					break;
				}
			}
			const behind = await this.stillNaming(old.slice(0, moved).flat());
			record.items = record.items.slice(0, moved);
			record.count = moved;
			if (moved === 0) {
				const list = this.records()[home];
				if (list) this.records()[home] = list.filter((r) => r !== record);
			}
			await this.save(home);
			return { moved, stopped, behind, skipped, id: moved ? record.id : null, folder: joinVaultPath(home, 'Codex'), backup };
		} finally {
			this.busy = false;
		}
	}

	/** The gathered-sheets records that concern this folder: the series itself, or any of its books. Live, so a row shows the state now. */
	recordsFor(root: string): GatherRecord[] {
		const map = this.host.settings.dashboard?.gathers ?? {};
		const home = this.scopeFor(root)?.home ?? root;
		// Also with Series mode off or the series taken out of Settings: a book keeps the Undo for its own sheets.
		return Object.entries(map).flatMap(([key, list]) => (Array.isArray(list) ? list : [])
			.filter((r) => cleanGathers([r]).length > 0 && (key === home || r.items.some((i) => i.book === root))))
			.sort((a, b) => a.at.localeCompare(b.at));
	}

	/** The newest gather that still has a sheet to bring back. */
	lastToUndo(root: string): GatherRecord | null {
		const open = this.recordsFor(root).filter((r) => r.state === 'applied');
		if (!open.length) return null;
		const ids = new Set(this.notes().map((p) => this.idOf(p)).filter(Boolean));
		return open.reverse().find((r) => r.items.some((i) => ids.has(i.id))) ?? null;
	}

	/** Put gathered sheets back in their books. Says what happened itself: it is started from a notice or the history. */
	async undo(id: string): Promise<void> {
		const hit = findGather(this.host.settings.dashboard?.gathers, id);
		if (this.busy) {
			new Notice(t('gather.busy'));
			return;
		}
		if (!hit || hit.record.state !== 'applied') return;
		this.busy = true;
		const working = new Notice(t('gather.undo.working'), 0);
		try {
			const { record, home } = hit;
			const items = cleanGathers([record])[0]?.items ?? [];
			const notes = this.notes();
			const wanted = new Set(items.map((i) => i.id).filter(Boolean));
			const ids = await this.idsOf(notes, new Set(items.flatMap((i) => [i.to, i.from])));
			const files = await this.filesNaming([...new Set([...items.map((i) => i.to), ...notes.filter((p) => wanted.has(ids.get(p) ?? ''))])]);
			const plan = planUngather(items, {
				notes,
				idAt: (p) => ids.get(p) ?? null,
				linksToTwin: this.linksToTwin(),
				exists: (p) => existsIgnoringCase(this.app, p),
				isOpen: (p) => this.host.isSheetOpen(p),
				lockedBy: this.lockedBy(files),
			});
			const block = this.blocksFor(plan.moves.map((m) => m.at), files)[0];
			if (block) {
				new Notice(t(`gather.block.${block}`), 15000);
				return;
			}
			let backup = '';
			if (plan.moves.length) {
				try {
					backup = await this.backUp(home, plan.moves.map((m) => ({ path: m.at, to: m.to })));
				} catch (err) {
					reportError(err);
					new Notice(t('gather.error.backup'), 10000);
					return;
				}
			}
			const done = new Set<GatheredSheet>(plan.back);
			let stopped: string | null = null;
			let moved = 0;
			const gone: string[] = [];
			for (const m of plan.moves) {
				const traces = this.traces(m.at).stored;
				const { at, error } = await this.moveOne(m.at, m.to);
				if (at) {
					moved++;
					done.add(m.item);
					gone.push(...traces);
				}
				if (error) {
					stopped = error;
					break;
				}
			}
			const behind = await this.stillNaming(gone);
			// What can never come back is let go; what is only in the way right now keeps its Undo.
			const final = new Set(plan.stays.filter((s) => FINAL_UNDO_STAYS.has(s.reason)).map((s) => s.item));
			const left = items.filter((i) => !done.has(i) && !final.has(i));
			record.items = left;
			if (left.length === 0) record.state = 'undone';
			await this.save(home);
			new Notice(this.undoMessage(moved, stopped, behind, plan, backup), 20000);
		} finally {
			working.hide();
			this.busy = false;
		}
	}

	private undoMessage(done: number, stopped: string | null, behind: readonly string[], plan: UndoPlan, backup: string): string {
		const lines = done || stopped || plan.stays.length === 0
			? [done === 1 ? t('gather.undo.done.one') : done ? t('gather.undo.done', { count: done }) : stopped ? t('gather.undo.none') : t('gather.undo.already')]
			: [t('gather.undo.none')];
		if (stopped) lines.push(t('gather.notice.stopped', { reason: stopped }));
		for (const s of plan.stays) lines.push(t(`gather.undo.stay.${s.reason}`, { name: s.item.name, other: s.other ?? '' }));
		if (behind.length) lines.push(t('gather.notice.behind', { files: behind.join(', ') }));
		if (backup && (done || behind.length)) lines.push(t('gather.notice.copies', { folder: backup }));
		return lines.join('\n');
	}

	/** After a gather: what happened, with Undo. */
	announce(result: GatherResult): void {
		const fragment = createFragment();
		const lines = [result.moved === 1 ? t('gather.notice.done.one', { folder: result.folder ?? '' }) : t('gather.notice.done', { count: result.moved, folder: result.folder ?? '' })];
		if (result.stopped) lines.push(t('gather.notice.stopped', { reason: result.stopped }));
		// Nothing left its place: "Moved 0 sheets" would only confuse.
		if (result.moved === 0 && result.stopped) lines.shift();
		// Every sheet changed between the list and the click.
		if (result.moved === 0 && !result.stopped) lines[0] = result.skipped.length ? '' : t('gather.notice.none');
		for (const name of result.skipped) lines.push(t('gather.notice.properties', { name }));
		if (result.stopped === t('gather.error.backup')) lines.splice(0, 1, result.stopped);
		if (result.behind.length) lines.push(t('gather.notice.behind', { files: result.behind.join(', ') }));
		const { id } = result;
		if (id && result.backup) lines.push(t('gather.notice.copies', { folder: result.backup }));
		if (id) lines.push(t('gather.notice.undoHow'));
		for (const text of lines.filter(Boolean)) fragment.createDiv({ cls: 'sg-gather-notice-line', text });
		const btn = id ? fragment.createEl('button', { cls: 'sg-setup-notice-open sg-alias-follow-notice-btn', text: t('gather.undo') }) : null;
		const notice = new Notice(fragment, result.stopped || result.behind.length || result.skipped.length ? 0 : 30000);
		if (!id) return;
		btn?.addEventListener('click', () => {
			notice.hide();
			this.undo(id).catch(reportError);
		});
	}
}
