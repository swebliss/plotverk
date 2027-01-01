import { plotverkEvents } from './utils/plotverk-events';
import { followRootMoves, movedPath, movedRoot, onPathMove, pathMoveMark } from './utils/project-move';
import { ItemView, WorkspaceLeaf, TFile, Notice, Menu, FuzzySuggestModal, App, MarkdownRenderer, Platform, ViewStateResult, Keymap, PaneType } from 'obsidian';
import type StorygridPlugin from './main';
import type { SocialMapsTab } from './social-maps-view';
import { setPhosphorIcon, GRID_VIEW_ICON } from './utils/icons';
import { renderScreenTitle } from './ui/top-bar';
import { reportError, runSafely } from './utils/report-error';
import { CharacterField, CharacterFieldTemplate, GridData } from './grid-data';
import { ERA_SHEET, EntityKind, UNTYPED_KIND, getKindSpec, getCodexKindOrder, getCodexGroups, groupFieldsIntoSections, builtInLabelOf, isRelationshipField } from './entities/entity-kinds';
import { isEraHowLong } from './timeline/timeline-eras';
import { buildRelationGraph, RelEntity, nonRelationText, parseRelationLines, relationChoices, fieldsToRelationSections, partitionRelationLines, classifyRelation, buildCustomRegistry, RELATIONSHIP_TYPE_OTHER, RelationLine } from './utils/relations';
import {
	StoryProject,
	EntityInfo,
	findCodexScopes,
	createEntityFile,
	kindForFile,
	projectRootFromGridPath,
	sheetPlaceLabels,
} from './entities/entity-manager';
import { scopeHoldsRoot, staysWithBook } from './entities/series-scope';
import { GatherModal } from './modals/gather-modal';
import { parseEntityDocument, sheetFields, builtInFrontmatterValue } from './entities/entity-parse';
import { renameEntitySheet } from './entities/sheet-rename';
import { buildEntityTree, descendantNames, EntityTreeNode } from './entities/entity-tree';
import { findSheetEditorLeaf, isSheetOpenInEditor, openSheetEditor } from './sheet-editor-view';
import { prepareSheetEdit } from './entities/sheet-edit';
import { writableTemplatesFor } from './entities/start-mode';
import { TextPromptModal, ConfirmModal } from './modals/prompt-modal';
import { openOrReveal } from './utils/workspace';
import { wantsNewTab } from './utils/screen-leaf';
import { isSafetyNetPath } from './utils/safety-paths';
import { renderSetupSheet } from './setups/setup-sheet';
import { SETUP_KIND, readSetup, setupDescription } from './setups/setup-store';
import { renderSetupBoard, renderSetupsExplainer } from './setups/setup-board';
import { renderSheetLines } from './setups/sheet-lines';
import { summarizeSetup } from './setups/book-order';
import { VirtualScroller } from './ui/virtual-scroller';
import { renderFieldWidget } from './ui/field-widgets';
import {
	appendSheetImage,
	imagesFromDataTransfer,
	isSheetOwnImage,
	listSheetImages,
	removalFor,
	removeSheetImage,
	resolveImageField,
	saveImageForSheet,
	sheetDeletePlan,
	trashSheet,
	targetForSheet,
	useAsPortrait,
} from './entities/sheet-images';
import { t } from './i18n';
import { isFamilyGroup, hasFamilyTie } from './utils/story-tree';
import { isEchoOfEarlierField } from './entities/field-types';
import { isPortraitKind, portraitCardText } from './entities/portrait-kinds';
import {
	SCENES_COLUMN,
	TableColumn,
	TableColumnGroup,
	TableSort,
	MAX_COLUMN_WIDTH,
	MIN_COLUMN_WIDTH,
	cellRaw,
	clampColumnWidth,
	columnTracks,
	fitColumnWidth,
	cycleSort,
	formatCell,
	moveColumnBy,
	moveColumnTo,
	shownColumns,
	sortRows,
	tableColumnGroups,
	toggleColumn,
} from './entities/codex-table';

export const VIEW_TYPE_CODEX = 'storygrid-codex-view';

/** Above this many items, the list/tiles view switches to windowed virtualization. */
const VIRTUALIZE_MIN = 80;
/** Fixed row height (px) for virtualized list rows — must match CSS. Desktop. */
const VIRTUAL_ROW_H = 56;
/** Taller touch row height on mobile (easier tap target). Must match CSS. */
const VIRTUAL_ROW_H_MOBILE = 64;
/** Extra rows rendered above/below the viewport on desktop. */
const VIRTUAL_OVERSCAN = 4;
/**
 * Larger overscan on mobile: iOS momentum scroll can travel 300+ px between
 * rAF ticks, so a small overscan would recycle rows that are still drifting
 * into view — this eliminates the flash-of-empty-row glitch.
 */
const VIRTUAL_OVERSCAN_MOBILE = 10;
/** Fixed card height (px) for virtualized tile grids — must match CSS. Desktop. */
const VIRTUAL_CARD_H = 240;
/** Shorter card on mobile. Must match CSS. */
const VIRTUAL_CARD_H_MOBILE = 200;
/** Taller card for portrait kinds (see entities/portrait-kinds.ts) — the overlapping photo adds height. Must match CSS. */
const VIRTUAL_CARD_H_PORTRAIT = 290;
const VIRTUAL_CARD_H_PORTRAIT_MOBILE = 270;
/** Gap between cards (px) — matches gap: 14px on .sg-codex-grid--tiles. */
const VIRTUAL_CARD_GAP = 14;
/** Minimum card width (px) — matches minmax(210px, 1fr) in .sg-codex-grid--tiles. */
const VIRTUAL_CARD_MIN_W = 210;
/** Narrower track for portrait cards (~20% narrower) — matches .sg-codex-grid--portrait. */
const VIRTUAL_CARD_MIN_W_PORTRAIT = 168;
/** Table view row height (px), phones included (a 48px tap target) — must match CSS. */
const TABLE_ROW_H = 48;
/** The table's Name column sorts under this id (column ids are b:/o:/scenes). */
const NAME_SORT = 'name';

/** One card appearance of a character inside a grid, in story order. */
interface Appearance {
	gridName: string;
	gridPath: string;
	cardTitle: string;
	columnLabel: string;
	order: number;
}

/** Where an entry page was opened from: a Social Maps tab (and which of its two tabs), or the Dashboard. */
export type CodexOrigin =
	| { leaf: WorkspaceLeaf; projectRoot: string; tab: SocialMapsTab; saved?: Record<string, unknown> }
	| { leaf: WorkspaceLeaf; projectRoot: string; dashboard: true };

/**
 * The Codex — a per-project worldbuilding hub.
 * Browse, search, create, and open Characters, Locations, Factions,
 * Systems, Items, and Scenes as a visual card gallery.
 */
export class StorygridCodexView extends ItemView {
	private plugin: StorygridPlugin;
	private projectRoot: string | null = null;
	private activeKind: EntityKind = 'character';
	/**
	 * Sidebar group ids the user has opened. Opt-IN, not opt-out: the sidebar
	 * starts fully folded for a clean overview, and nothing ever force-opens a
	 * group — otherwise selecting a kind would make its group impossible to fold.
	 */
	private expandedGroups: Set<string> = new Set();
	private searchQuery: string = '';
	/** characterFilePath → ordered appearances across this project's grids */
	private appearanceIndex: Map<string, Appearance[]> = new Map();
	private refreshTimer: number | null = null;
	private _projectChangedHandler: (() => void) | null = null;
	/** File paths of location tree nodes the user has folded shut */
	private collapsedLocations: Set<string> = new Set();
	/** When set, the Codex shows this entity's rendered detail page instead of the gallery */
	private detailPath: string | null = null;
	/** Whether the sheet page's "Images" section is unfolded (folded by default; kept across re-renders). */
	private imagesOpen = false;
	/** Set only when the entry was opened from Social Maps; powers the "Back to …" button. Never saved in view state. */
	private origin: CodexOrigin | null = null;
	/** Entries left by clicking a relationship chip, newest last: "Back to <name>" walks them back. */
	private cameFrom: string[] = [];
	/** Gallery layout: 'tiles' (default card grid), 'list' (detail rows) or 'table' (one row per sheet, a column per short fact) */
	private viewMode: 'tiles' | 'list' | 'table' = 'tiles';
	/** Table view: the column it is sorted by (not saved; back to the usual order for another kind). */
	private tableSort: TableSort = { id: null, dir: 1 };
	private tableSortKind: EntityKind | null = null;
	/** Table view: redraws only the table (after a sort or a column change), not the whole Codex. */
	private tableRerender: (() => void) | null = null;
	/** Table view: the columns the open kind offers, as last drawn. */
	private tableGroups: TableColumnGroup[] = [];
	/** Table view: the Columns button, and the small Columns window while it is open. */
	private colsBtn: HTMLElement | null = null;
	private colsPop: HTMLElement | null = null;
	private colsPopKind: EntityKind | null = null;
	private colsPopCleanup: (() => void) | null = null;
	/** Active windowed scroller for the list view (large collections only) */
	private galleryScroller: VirtualScroller | null = null;
	/** Watches the gallery container so the JS-computed column count in the
	 *  virtualized tile-grid branch of renderGallery() doesn't go stale after
	 *  a window/pane resize. */
	private galleryResizeObserver: ResizeObserver | null = null;
	private galleryResizeTimer: number | null = null;
	private lastGalleryWidth: number | null = null;
	/** Cache for getDisplayText() — see cachedProjectForDisplay(). undefined means "not yet computed". */
	private _displayProjectCache: StoryProject | null | undefined = undefined;
	private _displayProjectActiveRootSeen: string | undefined = undefined;
	/** Set true by the vault listeners in onOpen() on any create/delete/rename
	 *  that could add/remove/move a project; forces cachedProjectForDisplay()
	 *  to recompute on the next getDisplayText() call. */
	private _projectsDirty = true;

	/** Returns the natural view mode for a kind based on its displayShape spec. */
	private defaultViewModeForKind(kind: EntityKind): 'tiles' | 'list' {
		return getKindSpec(kind).displayShape === 'row' ? 'list' : 'tiles';
	}

	constructor(leaf: WorkspaceLeaf, plugin: StorygridPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_CODEX;
	}

	getDisplayText(): string {
		const project = this.cachedProjectForDisplay();
		return project ? t('codex.tabTitleWithProject', { name: project.name }) : t('codex.title');
	}

	getIcon(): string {
		return 'sg-globe';
	}

	// ─── Lifecycle / state ─────────────────────────────────────────────────────

	/**
	 * Does a changed vault path matter to the project currently on screen?
	 * Gates the vault/metadataCache listeners below so an edit anywhere else
	 * in the vault doesn't force a full Codex rebuild. Same prefix-match
	 * convention currentProject() uses further down; mirrors touchesScope()
	 * in social-maps-view.ts, adapted to this view's projectRoot.
	 */
	private touchesScope(path: string): boolean {
		if (isSafetyNetPath(path)) return false;
		if (!this.projectRoot) return true;
		return (
			path === this.projectRoot ||
			path.startsWith(this.projectRoot + '/') ||
			this.projectRoot.startsWith(path + '/') ||
			this.plugin.entityIndex.touchesScope(this.projectRoot, path)
		);
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass('sg-codex-root');

		// Re-render when files change so the gallery stays live. Gated by
		// touchesScope() so an edit anywhere else in the vault doesn't force a
		// full teardown/rebuild of a Codex that isn't showing that project.
		const scheduleRefresh = () => {
			if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
			this.refreshTimer = window.setTimeout(() => { void this.renderAll(); }, 400);
		};
		this.registerEvent(this.app.vault.on('create', (f) => {
			this._projectsDirty = true;
			if (this.touchesScope(f.path)) scheduleRefresh();
		}));
		this.registerEvent(this.app.vault.on('delete', (f) => {
			this._projectsDirty = true;
			if (this.touchesScope(f.path)) scheduleRefresh();
		}));
		this.registerEvent(this.app.vault.on('rename', (f, oldPath) => {
			this._projectsDirty = true;
			if (this.touchesScope(f.path) || this.touchesScope(oldPath)) scheduleRefresh();
		}));
		this.registerEvent(this.app.metadataCache.on('changed', (f) => {
			if (this.touchesScope(f.path)) scheduleRefresh();
		}));

		this._projectChangedHandler = () => {
			this.projectRoot = '';
			void this.renderAll();
		};
		plotverkEvents.addEventListener('storygrid:project-changed', this._projectChangedHandler);
		// The project's folder (or the open sheet) was renamed or moved: keep showing it at its
		// new place. Runs before this view's own rename listener, which then redraws.
		this.register(onPathMove((move) => {
			if (this.projectRoot !== null) this.projectRoot = movedRoot(this.projectRoot, move) ?? this.projectRoot;
			if (this.detailPath !== null) this.detailPath = movedPath(this.detailPath, move) ?? this.detailPath;
			if (this.origin) {
				// "Back to …" follows the folder; what Social Maps showed may hold old paths, so it starts fresh.
				const root = movedRoot(this.origin.projectRoot, move);
				this.origin = { ...this.origin, projectRoot: root ?? this.origin.projectRoot, ...('tab' in this.origin ? { saved: undefined } : {}) };
			}
			this._projectsDirty = true;
		}));

		// The table's Columns window belongs to this tab: another tab coming forward closes it.
		this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => {
			if (leaf && leaf !== this.leaf) this.closeColumnsPicker(false);
		}));

		// Plot Grid cards followed a renamed sheet and are saved: recount "In N scenes".
		const onGridLinksChanged = () => scheduleRefresh();
		plotverkEvents.addEventListener('storygrid:grid-links-changed', onGridLinksChanged);
		this.register(() => plotverkEvents.removeEventListener('storygrid:grid-links-changed', onGridLinksChanged));

		// Paste a picture while a sheet is open here (Ctrl+V / Cmd+V, or the
		// paste box on a phone): it joins that sheet's images.
		this.registerDomEvent(this.containerEl.doc, 'paste', (e: ClipboardEvent) => this.handleImagePaste(e));

		await this.renderAll();
	}

	async onClose(): Promise<void> {
		if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
		this.galleryScroller?.destroy();
		this.galleryScroller = null;
		this.galleryResizeObserver?.disconnect();
		this.galleryResizeObserver = null;
		if (this.galleryResizeTimer) window.clearTimeout(this.galleryResizeTimer);
		this.closeColumnsPicker(false);
		if (this._projectChangedHandler) {
			plotverkEvents.removeEventListener('storygrid:project-changed', this._projectChangedHandler);
			this._projectChangedHandler = null;
		}
	}

	getState(): Record<string, unknown> {
		return { projectRoot: this.projectRoot, activeKind: this.activeKind, detailPath: this.detailPath };
	}

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		if (state && typeof state['projectRoot'] === 'string') {
			this.projectRoot = state['projectRoot'];
		}
		if (state && typeof state['activeKind'] === 'string') {
			this.activeKind = state['activeKind'];
			this.viewMode = this.defaultViewModeForKind(this.activeKind);
			this.revealKindInSidebar(this.activeKind);
		}
		if (state && typeof state['detailPath'] === 'string') {
			this.detailPath = state['detailPath'];
			this.cameFrom = [];
		}
		await this.renderAll();
		await super.setState(state, result);
	}

	/** Switch the Codex to the rendered detail page for an entity. */
	private showDetail(entity: EntityInfo): void {
		this.detailPath = entity.file.path;
		this.origin = null;
		this.cameFrom = [];
		void this.renderAll();
	}

	/** Open an entry in a new Codex tab (or split / window), leaving this tab as it is. */
	private openEntryInNewTab(entity: EntityInfo, where: PaneType | boolean = 'tab'): void {
		const root = this.currentProject()?.rootPath ?? this.projectRoot ?? '';
		runSafely(this.plugin.openCodexInNewTab(root, entity.file.path, where));
	}

	/**
	 * A click opens the entry here; Ctrl/Cmd-click or a middle-click opens it
	 * in a new tab (Obsidian's own convention for links and files).
	 */
	private wireEntryOpen(card: HTMLElement, entity: EntityInfo): void {
		card.addEventListener('click', (e) => {
			const where = Keymap.isModEvent(e);
			if (where) this.openEntryInNewTab(entity, where);
			else this.showDetail(entity);
		});
		// Stop the middle button's scroll-anywhere cursor, then open on release.
		card.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
		card.addEventListener('auxclick', (e) => {
			if (e.button !== 1) return;
			e.preventDefault();
			this.openEntryInNewTab(entity);
		});
	}

	/** Used by the plugin to point an existing codex tab at a project. */
	/**
	 * Open the sidebar group that owns `kind`, so a programmatic jump doesn't
	 * land the user on a kind they cannot see in the nav. Only called for
	 * navigation — never from render, which would defeat manual folding.
	 */
	private revealKindInSidebar(kind: EntityKind): void {
		const group = getCodexGroups().find((g) => g.kinds.includes(kind));
		if (group) this.expandedGroups.add(group.id);
	}

	async showProject(projectRoot: string): Promise<void> {
		this.projectRoot = projectRoot;
		await this.renderAll();
	}

	/** Navigate to the detail page for a specific entity file path (called externally). */
	async openEntityDetail(filePath: string, origin?: CodexOrigin): Promise<void> {
		this.detailPath = filePath;
		this.origin = origin ?? null;
		this.cameFrom = [];
		void this.renderAll();
	}

	/** Reset to the gallery (clears any open detail page). Called when the user asks to open the Codex without a specific entity. */
	goHome(): void {
		this.detailPath = null;
		this.origin = null;
		this.cameFrom = [];
		void this.renderAll();
	}

	/** Show one category's page (e.g. the Setups board), no sheet open. */
	showKind(kind: EntityKind): void {
		this.activeKind = kind;
		this.viewMode = this.defaultViewModeForKind(kind);
		this.goHome();
	}

	/**
	 * Cheap, side-effect-free read for getDisplayText() — Obsidian calls that
	 * for every tab-title render, and currentProject() below does a
	 * vault-wide scope scan and mutates this.projectRoot, which is wasteful
	 * (and semantically wrong for a "getter") to redo on every call. Only
	 * recomputes when the Dashboard's active project changed, or a vault
	 * event that could affect project discovery fired since the last call
	 * (see _projectsDirty, set in onOpen()'s vault listeners above).
	 */
	private cachedProjectForDisplay(): StoryProject | null {
		const activeRoot = this.plugin.settings.activeProjectRoot;
		if (
			this._displayProjectCache === undefined ||
			this._projectsDirty ||
			activeRoot !== this._displayProjectActiveRootSeen
		) {
			this._displayProjectCache = this.currentProject();
			this._displayProjectActiveRootSeen = activeRoot;
			this._projectsDirty = false;
		}
		return this._displayProjectCache;
	}

	private currentProject(): StoryProject | null {
		const scopes = findCodexScopes(this.app, this.plugin.settings);
		if (scopes.length === 0) return null;

		// Dashboard-selected project is the primary source of truth
		const activeRoot = this.plugin.settings.activeProjectRoot;
		if (activeRoot) {
			// A book in a series opens its series' shared Codex, also when the book's folder is elsewhere.
			const home = this.plugin.entityIndex.scopeFor(activeRoot).home;
			const fromDash = scopes.find((p) => p.rootPath === activeRoot)
				?? scopes.find((p) => p.rootPath === home)
				?? scopes.find((p) => activeRoot.startsWith(p.rootPath + '/'));
			if (fromDash) {
				this.projectRoot = fromDash.rootPath;
				return fromDash;
			}
		}

		// Exact match on the locally stored root (workspace restore / setState)
		const exact = scopes.find((p) => p.rootPath === this.projectRoot);
		if (exact) return exact;

		// In series mode: resolve up to parent series scope
		if (this.plugin.settings.isSeriesMode && this.projectRoot) {
			const root = this.projectRoot;
			const parent = scopes.find(
				(p) => root === p.rootPath ||
					root.startsWith(p.rootPath + '/')
			);
			if (parent) {
				this.projectRoot = parent.rootPath;
				return parent;
			}
		}

		// Final fallback: active series, then first
		const activeSeriesId = this.plugin.settings.activeSeriesId;
		if (this.plugin.settings.isSeriesMode && activeSeriesId) {
			const sr = this.plugin.settings.seriesRegistry?.[activeSeriesId];
			const activeScope = sr ? scopes.find((p) => p.rootPath === sr.rootPath) : null;
			if (activeScope) {
				this.projectRoot = activeScope.rootPath;
				return activeScope;
			}
		}

		this.projectRoot = scopes[0].rootPath;
		return scopes[0];
	}

	// ─── Appearance index (character → scene cards across grids) ──────────────

	/** Grids already read, per grid file. A grid is read again as soon as it changes
	 *  (modified time or size differs), so the index is never older than the files. */
	private gridReadCache = new WeakMap<TFile, { mtime: number; size: number; grid: GridData }>();

	/** The grid in `gridFile`, read from disk only when it changed since the last read. */
	private async readGridForIndex(gridFile: TFile): Promise<GridData> {
		const { mtime, size } = gridFile.stat;
		const hit = this.gridReadCache.get(gridFile);
		if (hit && hit.mtime === mtime && hit.size === size) return hit.grid;
		const grid = JSON.parse(await this.app.vault.read(gridFile)) as GridData;
		this.gridReadCache.set(gridFile, { mtime, size, grid });
		return grid;
	}

	private async buildAppearanceIndex(project: StoryProject): Promise<void> {
		this.appearanceIndex = new Map();
		for (const gridFile of project.gridFiles) {
			let grid: GridData;
			try {
				grid = await this.readGridForIndex(gridFile);
			} catch {
				continue;
			}
			// A grid file whose content parses to `null` (or any non-object) would
			// otherwise throw on the very next line reading `.columns` off it —
			// and since renderAll() empties the container before awaiting this
			// function, that uncaught exception left the whole Codex blank.
			if (!grid || typeof grid !== 'object') continue;
			const colOrder = new Map<string, { order: number; label: string }>();
			(grid.columns ?? []).forEach((c) => colOrder.set(c.id, { order: c.order, label: c.label }));

			for (const card of grid.cards ?? []) {
				for (const charPath of card.characterPaths ?? []) {
					const col = colOrder.get(card.colId);
					const list = this.appearanceIndex.get(charPath) ?? [];
					list.push({
						gridName: grid.name,
						gridPath: gridFile.path,
						cardTitle: card.title || t('codex.card.untitled'),
						columnLabel: col?.label ?? '',
						order: col?.order ?? 999,
					});
					this.appearanceIndex.set(charPath, list);
				}
			}
		}
		for (const list of this.appearanceIndex.values()) {
			list.sort((a, b) => a.order - b.order);
		}
	}

	// ─── Rendering ─────────────────────────────────────────────────────────────

	/** Bumped on every render; stale async renders bail out instead of
	 *  appending a second copy of the page after a newer render finished. */
	private _renderGen = 0;

	private async renderAll(): Promise<void> {
		const gen = ++this._renderGen;
		const el = this.contentEl;
		el.empty();
		this.tableRerender = null;
		this.colsBtn = null;
		// The Columns window belongs to one kind's table: leaving it closes the window.
		if (this.colsPop && (this.detailPath || this.viewMode !== 'table' || this.colsPopKind !== this.activeKind)) {
			this.closeColumnsPicker(false);
		}
		// Marks "a single sheet's page is showing" for the stylesheet (the store's
		// checker flags :has(), so the CSS keys off this class instead).
		el.toggleClass('sg-codex-root--detail', !!this.detailPath);

		const project = this.currentProject();
		if (!project) {
			this.renderNoProjects(el);
			return;
		}

		await this.buildAppearanceIndex(project);
		if (gen !== this._renderGen) return;

		// Detail mode: a single entity's rendered page replaces the gallery.
		if (this.detailPath) {
			const file = this.app.vault.getAbstractFileByPath(this.detailPath);
			if (file instanceof TFile) {
				await this.renderDetail(el, file);
				return;
			}
			this.detailPath = null; // file vanished — fall back to the gallery
			el.removeClass('sg-codex-root--detail');
		}

		this.renderHeader(el, project);
		this.renderIntro(el);

		const body = el.createDiv({ cls: 'sg-codex-body' });
		this.renderSidebar(body, project);
		this.renderGallery(body, project);
		if (Platform.isPhone && this.phoneNavOpen) this.renderPhoneNavSheet(el, project);
	}

	// ─── Phone menu — a ☰ button next to the section heading + bottom sheet ─────

	/** Whether the phone menu sheet is open; kept across re-renders (picking a kind or a background refresh re-renders). */
	private phoneNavOpen = false;
	private phoneNavScrollTop = 0;
	/** The sheet already slid in — later re-renders (background refresh) show it without replaying the animation. */
	private phoneNavShown = false;

	/** Phones hide the sidebar; this boxed ☰ sits left of the "Characters" heading (no extra bar). */
	private renderPhoneNavButton(el: HTMLElement, spec: ReturnType<typeof getKindSpec>): void {
		const btn = el.createEl('button', {
			cls: 'sg-codex-phone-nav',
			attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': t('codex.phoneNav.aria', { plural: spec.plural }) },
		});
		setPhosphorIcon(btn, 'list', '☰');
		btn.addEventListener('click', () => {
			// Open with the current kind's group unfolded, so "you are here" is visible.
			const group = getCodexGroups().find((g) => g.kinds.includes(this.activeKind));
			if (group) this.expandedGroups.add(group.id);
			this.phoneNavOpen = true;
			this.phoneNavShown = false;
			this.phoneNavScrollTop = 0;
			void this.renderAll();
		});
	}

	private renderPhoneNavSheet(el: HTMLElement, project: StoryProject): void {
		const close = () => { this.phoneNavOpen = false; void this.renderAll(); };
		const instant = this.phoneNavShown;
		this.phoneNavShown = true;
		const backdrop = el.createDiv({ cls: 'sg-codex-phone-sheet-backdrop' });
		if (instant) backdrop.addClass('is-instant');
		backdrop.addEventListener('click', close);
		const sheet = el.createDiv({ cls: 'sg-codex-phone-sheet', attr: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('codex.phoneNav.title') } });
		if (instant) sheet.addClass('is-instant');
		sheet.createDiv({ cls: 'sg-codex-phone-sheet-grip' });
		const head = sheet.createDiv({ cls: 'sg-codex-phone-sheet-head' });
		head.createEl('h3', { text: t('codex.phoneNav.title') });
		const x = head.createEl('button', { cls: 'sg-codex-phone-sheet-close clickable-icon', attr: { type: 'button', 'aria-label': t('codex.phoneNav.close') } });
		setPhosphorIcon(x, 'x', '×');
		x.addEventListener('click', close);
		const list = sheet.createDiv({ cls: 'sg-codex-phone-sheet-list' });
		this.renderNavTree(list, project, () => { this.phoneNavOpen = false; });
		// A full re-render (background refresh) rebuilds the sheet: keep the list where the thumb left it.
		list.scrollTop = this.phoneNavScrollTop;
		list.addEventListener('scroll', () => { this.phoneNavScrollTop = list.scrollTop; });
	}

	// ─── Detail page — a custom rendered entity sheet (no markdown tab) ─────────

	/** A sheet's picture when it has none of its own: its kind's icon — or the hourglass for an Event sheet that is an era (How Long = "An era"), so eras stand out among the events. */
	private sheetIcon(file: TFile, spec: ReturnType<typeof getKindSpec>): { icon: string; fallbackIcon: string; label?: string } {
		if (spec.kind === 'event' && isEraHowLong(this.app.metadataCache.getFileCache(file)?.frontmatter?.['how-long'])) {
			return { icon: ERA_SHEET.icon, fallbackIcon: ERA_SHEET.fallbackIcon, label: t('timeline.key.era') };
		}
		return { icon: spec.icon, fallbackIcon: spec.fallbackIcon };
	}

	private async renderDetail(el: HTMLElement, file: TFile): Promise<void> {
		const gen = this._renderGen;
		let content: string;
		try {
			content = await this.app.vault.read(file);
		} catch {
			this.detailPath = null;
			await this.renderAll();
			return;
		}
		if (gen !== this._renderGen) return;
		const parsed = parseEntityDocument(content, file.basename);
		// The sheet's own type wins; an untyped one counts as the kind of folder it
		// sits in. Never 'character' by default — Edit would re-save it as one.
		const kind = parsed.kind ?? kindForFile(this.app, file) ?? UNTYPED_KIND;
		const spec = getKindSpec(kind);
		// Merge against the spec so empty (unwritten) fields are known — they
		// power the "not written yet" chips and the completion meter.
		const fields = sheetFields(kind, parsed);
		const entity: EntityInfo = {
			file, kind, name: parsed.name, facts: [], imagePath: null, parent: null, entityId: null,
		};

		const page = el.createDiv({ cls: `sg-detail sg-detail--${kind}` });

		// ── Banner: back · kind chip · actions (name lives in the hero) ────────
		const band = page.createDiv({ cls: 'sg-detail-band' });
		const goBack = () => { this.detailPath = null; this.origin = null; this.cameFrom = []; this.activeKind = kind; void this.renderAll(); };

		// Came from Social Maps? Offer the way back — unless that tab has been closed since.
		const origin = this.origin;
		if (origin && 'tab' in origin && this.plugin.canReturnToOrigin(origin)) {
			const label = t(origin.tab === 'tree' ? 'codex.detail.backToStoryTree' : 'codex.detail.backToConnectionsMap');
			band.addClass('sg-detail-band--has-origin');
			const backToMaps = band.createEl('button', { cls: 'sg-detail-back sg-detail-back--origin', title: label });
			setPhosphorIcon(backToMaps.createSpan(), 'arrow-left', '‹');
			backToMaps.createSpan({ text: label });
			backToMaps.addEventListener('click', () => runSafely(this.plugin.returnToOrigin(origin)));
		}
		// Came from the Dashboard (a Setups line)? Offer the way back while it is open.
		if (origin && 'dashboard' in origin && this.plugin.canReturnToOrigin(origin)) {
			const label = t('codex.detail.backToDashboard');
			band.addClass('sg-detail-band--has-origin');
			const backToDash = band.createEl('button', { cls: 'sg-detail-back sg-detail-back--origin', title: label });
			setPhosphorIcon(backToDash.createSpan(), 'arrow-left', '‹');
			backToDash.createSpan({ text: label });
			backToDash.addEventListener('click', () => runSafely(this.plugin.returnToOrigin(origin)));
		}

		// Arrived by clicking a relationship chip: back to the entry it was on.
		const prevPath = this.cameFrom[this.cameFrom.length - 1];
		const prevFile = prevPath ? this.app.vault.getAbstractFileByPath(prevPath) : null;
		if (prevFile instanceof TFile) {
			const label = t('codex.detail.backToEntry', { name: prevFile.basename });
			band.addClass('sg-detail-band--has-origin');
			const backToEntry = band.createEl('button', { cls: 'sg-detail-back sg-detail-back--origin', title: label });
			setPhosphorIcon(backToEntry.createSpan(), 'arrow-left', '‹');
			backToEntry.createSpan({ text: label });
			backToEntry.addEventListener('click', () => {
				this.cameFrom.pop();
				this.detailPath = prevFile.path;
				void this.renderAll();
			});
		}

		const back = band.createEl('button', { cls: 'sg-detail-back', title: t('codex.detail.backTo', { plural: spec.plural }) });
		setPhosphorIcon(back.createSpan(), 'arrow-left', '‹');
		back.createSpan({ text: spec.plural });
		back.addEventListener('click', goBack);

		const chip = band.createDiv({ cls: 'sg-detail-chip', attr: { role: 'button', tabindex: '0', 'aria-label': t('codex.detail.backTo', { plural: spec.plural }), title: t('codex.detail.backTo', { plural: spec.plural }) } });
		setPhosphorIcon(chip, spec.icon, spec.fallbackIcon);
		chip.addEventListener('click', goBack);
		chip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goBack(); } });

		band.createDiv({ cls: 'sg-detail-name', text: parsed.name });

		band.createDiv({ cls: 'sg-detail-band-spacer' });

		// A Bloodline (or a faction whose Type says Family / House): open its family in the Story Tree.
		const projectRoot = this.projectRoot;
		if (projectRoot && isFamilyGroup(kind, fields)) {
			band.addClass('sg-detail-band--has-tree');
			const treeBtn = band.createEl('button', { cls: 'sg-detail-action sg-detail-action--tree' });
			setPhosphorIcon(treeBtn.createSpan(), 'tree-structure', '⌥');
			treeBtn.createSpan({ text: t('codex.detail.viewFamilyTree') });
			treeBtn.addEventListener('click', (e) => void this.plugin.openFamilyTree(projectRoot, file.path, wantsNewTab(e)));
		}

		// A character with family on either sheet: open the Family tree focused on them.
		// Shown once the project's sheets are read, so it never offers an empty tree.
		if (projectRoot && kind === 'character') {
			band.addClass('sg-detail-band--has-tree');
			const personBtn = band.createEl('button', { cls: 'sg-detail-action sg-detail-action--tree' });
			setPhosphorIcon(personBtn.createSpan(), 'tree-structure', '⌥');
			personBtn.createSpan({ text: t('codex.detail.viewFamilyTree') });
			personBtn.addEventListener('click', (e) => void this.plugin.openPersonFamilyTree(projectRoot, file.path, wantsNewTab(e)));
			personBtn.hide();
			void this.hasFamilyInProject(projectRoot, file.path).then((yes) => { if (yes) personBtn.show(); });
		}

		// Every faction: open its own org chart in the Story Tree (after the family button when both apply).
		if (projectRoot && kind === 'faction') {
			band.addClass('sg-detail-band--has-tree');
			const factionBtn = band.createEl('button', { cls: 'sg-detail-action sg-detail-action--tree' });
			setPhosphorIcon(factionBtn.createSpan(), 'users-three', '⌥');
			factionBtn.createSpan({ text: t('codex.detail.viewFactionTree') });
			factionBtn.addEventListener('click', (e) => void this.plugin.openFactionTree(projectRoot, file.path, wantsNewTab(e)));
		}

		const editBtn = band.createEl('button', { cls: 'sg-detail-action sg-detail-action--primary', text: t('codex.detail.edit') });
		editBtn.addEventListener('click', () => { runSafely(this.editEntity(entity)); });

		const moreBtn = band.createEl('button', { cls: 'sg-detail-action', title: t('codex.detail.more'), attr: { 'aria-label': t('codex.detail.more') } });
		setPhosphorIcon(moreBtn, 'dots-three', '⋯');
		moreBtn.addEventListener('click', (e) => this.showDetailMenu(e, entity));

		// A setup is a text page of its own parts (stage, notes, links, places).
		if (kind === SETUP_KIND) {
			page.addClass('sg-detail--setup-page');
			const setupRoot = this.plugin.entityIndex.rootFor(file.path);
			const lookups = setupRoot !== null ? await this.plugin.setupPlaces.lookups(setupRoot, { series: true }) : undefined;
			if (gen !== this._renderGen) return;
			const linkable = this.plugin.entityIndex.entriesFor(file.path);
			const places = setupRoot === null ? new Map<string, string>() : sheetPlaceLabels(this.app, setupRoot, linkable);
			await renderSetupSheet(page, {
				lookups,
				app: this.app,
				component: this,
				setupIndex: this.plugin.setupIndex,
				entities: () => this.plugin.entityIndex.getAllEntities(),
				linkable: () => linkable,
				placeOf: (e) => places.get(e.file.path),
				openEntity: (target) => {
					this.cameFrom.push(file.path);
					this.detailPath = target.path;
					void this.renderAll();
				},
				edit: () => { runSafely(this.editEntity(entity)); },
				openCard: (gridPath, cardId) => { runSafely(this.plugin.revealGridCard(gridPath, cardId)); },
			}, file, parsed.name, fields);
			return;
		}

		const quoteField = fields.find(
			(f) => (f.type === 'text') && f.value.trim() &&
				/one[- ]line|one sentence|essence|motto|creed|core belief|in one/i.test(f.label)
		);
		const heroSpecs = spec.heroFields ?? [];
		const heroLabels = new Set(heroSpecs.map((h) => h.label));
		const nameLabels = ['Full Name', 'Name', 'Title', 'Topic'];

		// ── Hero: portrait · name · vitals line · essence · completion ─────────
		const hero = page.createDiv({ cls: 'sg-detail-hero' });
		const imageField = fields.find((f) => f.type === 'image' && f.value.trim());
		const portrait = hero.createDiv({ cls: 'sg-detail-portrait' });
		const imgFile = imageField ? resolveImageField(this.app, imageField.value, file.path) : null;
		if (imgFile instanceof TFile) {
			portrait.createEl('img', { attr: { src: this.app.vault.getResourcePath(imgFile), alt: parsed.name } });
		} else {
			const ph = portrait.createDiv({ cls: 'sg-detail-portrait-ph' });
			const look = this.sheetIcon(file, spec);
			setPhosphorIcon(ph, look.icon, look.fallbackIcon);
		}

		const heroInfo = hero.createDiv({ cls: 'sg-detail-hero-info' });
		const heroTop = heroInfo.createDiv({ cls: 'sg-detail-hero-top' });
		heroTop.createSpan({ cls: 'sg-detail-hero-name', text: parsed.name });
		heroTop.createSpan({ cls: 'sg-detail-hero-kind', text: spec.singular });
		// A short identity line from the first couple of filled vitals (Role · Age)
		const vitalsInline = fields
			.filter((f) => f.type === 'text' && f.value.trim() &&
				!nameLabels.includes(builtInLabelOf(f)) && f !== quoteField && !heroLabels.has(builtInLabelOf(f)))
			.slice(0, 2)
			.map((f) => f.value.trim());
		if (vitalsInline.length > 0) {
			heroTop.createSpan({ cls: 'sg-detail-hero-sub', text: vitalsInline.join(' · ') });
		}
		if (quoteField) {
			heroInfo.createDiv({ cls: 'sg-detail-quote', text: `“${quoteField.value.trim()}”` });
		}
		this.renderImagesSection(page, file);

		const grid = page.createDiv({ cls: 'sg-detail-grid' });

		// ── Aside: vitals + appearances ─────────────────────────────────────────
		const aside = grid.createDiv({ cls: 'sg-detail-aside' });
		// Block types (prose, lists, tables) need the full width of the main column;
		// only single-value fields belong in the narrow Vitals rail. And only the
		// kind's OWN built-in fields belong in Vitals at all — same rule the editor's
		// rail already follows (railFactFields in entity-modal.ts). A field you add
		// with the field builder keeps its own titled section instead, in whatever
		// category you actually filed it under; before this it landed in Vitals no
		// matter what section you picked, because this filter didn't check.
		const isBlock = (f: CharacterField) =>
			f.type === 'textarea' || f.type === 'list' || f.type === 'table';
		const defaultLabels = new Set(spec.defaultFields.map((d) => d.label));
		const factFields = fields.filter(
			(f) => !isBlock(f) && f.type !== 'image' && f.value.trim() && defaultLabels.has(builtInLabelOf(f)) &&
				!nameLabels.includes(builtInLabelOf(f)) && f !== quoteField && !heroLabels.has(builtInLabelOf(f))
		);
		if (factFields.length > 0) {
			const box = aside.createDiv({ cls: 'sg-detail-facts' });
			box.createDiv({ cls: 'sg-detail-facts-title', text: t('codex.detail.vitalsTitle') });
			for (const f of factFields) {
				const row = box.createDiv({ cls: 'sg-detail-fact' });
				if (f.config?.tint) row.setAttr('data-tint', f.config.tint);
				const key = row.createDiv({ cls: 'sg-detail-fact-key', text: f.label });
				// The field's craft question, shown on hover. A visible ⓘ on every
				// row would clutter a page meant to be scanned at a glance.
				if (f.prompt) key.setAttr('title', f.prompt);
				const val = row.createDiv({ cls: 'sg-detail-fact-val' });
				if (f.type === 'text') {
					this.renderInline(val, f.value, file.path);
				} else {
					renderFieldWidget(val, f, 'read', { app: this.app, onChange: () => {} });
				}
			}
		}

		// Character appearances across grids
		if (kind === 'character') {
			const appearances = this.appearanceIndex.get(file.path) ?? [];
			if (appearances.length > 0) {
				const box = aside.createDiv({ cls: 'sg-detail-facts' });
				box.createDiv({ cls: 'sg-detail-facts-title', text: appearances.length === 1 ? t('codex.detail.appearsInOne', { count: appearances.length }) : t('codex.detail.appearsInOther', { count: appearances.length }) });
				for (const a of appearances.slice(0, 12)) {
					const row = box.createDiv({ cls: 'sg-detail-appearance' });
					row.setAttribute('role', 'button');
					row.setAttribute('tabindex', '0');
					row.createSpan({ cls: 'sg-detail-appearance-col', text: a.columnLabel || a.gridName });
					row.createSpan({ cls: 'sg-detail-appearance-title', text: a.cardTitle });
					const openGrid = (e: MouseEvent | KeyboardEvent) => {
						const g = this.app.vault.getAbstractFileByPath(a.gridPath);
						if (g instanceof TFile) runSafely(this.plugin.openGridFile(g, wantsNewTab(e)));
					};
					row.addEventListener('click', openGrid);
					row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') openGrid(e); });
				}
			}
		}

		// ── Main: drives · connections · prose sections ────────────────────────
		const main = grid.createDiv({ cls: 'sg-detail-main' });

		// Drives chip grid — the craft heart of this kind (Want/Need/Flaw etc.)
		// Reading page shows only what the writer filled in: an empty drive gets no
		// chip, and with none filled the whole section stays off the page. Edit
		// still lists every field.
		const heroFieldSpecs = spec.heroFields ?? [];
		const filledHeroes = heroFieldSpecs
			.map((heroSpec) => ({ heroSpec, matched: fields.find((f) => builtInLabelOf(f) === heroSpec.label) }))
			.filter(({ matched }) => !!matched?.value.trim());
		if (filledHeroes.length > 0) {
			const drivesSection = main.createDiv({ cls: 'sg-detail-section sg-detail-section--drives' });
			drivesSection.createDiv({ cls: 'sg-detail-section-title', text: spec.heroTitle ?? t('codex.detail.coreDrivesFallback') });
			const drivesGrid = drivesSection.createDiv({ cls: 'sg-detail-drives' });
			for (const { heroSpec, matched } of filledHeroes) {
				const chip = drivesGrid.createDiv({ cls: 'sg-detail-drive-chip' });
				const chipIcon = chip.createSpan({ cls: 'sg-detail-drive-icon' });
				setPhosphorIcon(chipIcon, heroSpec.icon, '•');
				// The writer's own name for the drive ("Desejo" for a renamed Want).
				const chipLabel = chip.createSpan({ cls: 'sg-detail-drive-label', text: matched?.label ?? heroSpec.label });
				if (matched?.prompt) chipLabel.setAttr('title', matched.prompt);
				chip.createDiv({ cls: 'sg-detail-drive-val', text: matched!.value.trim() });
			}
		}

		/** Relationships prose fields the chips stand in for (left out of the sections below). */
		let relProse: CharacterField[] = [];
		// Relationship chips — from the Relationships prose AND any typed field
		// that links to real Codex entries, so both routes show up here.
		{
			const relSources = fields.filter(
				(f) => (f.type === 'textarea' && isRelationshipField(f)) ||
					(f.type === 'tags' && f.config?.entityLink)
			);
			const relations: ReturnType<typeof parseRelationLines> = [];
			const seen = new Set<string>();
			for (const text of Object.values(fieldsToRelationSections(relSources))) {
				for (const rel of parseRelationLines(text)) {
					const key = `${rel.label.toLowerCase()}→${rel.target}`;
					if (seen.has(key)) continue;
					seen.add(key);
					relations.push(rel);
				}
			}
			relProse = relations.length > 0 ? relSources.filter((f) => f.type === 'textarea') : [];
			if (relations.length > 0) {
				// Key relationships (father/mother/partner/… — the main words)
				// first, everything else under its own quieter heading. Chips
				// carry the relation type's map color as an underline bar, and
				// a small meter when the writer declared a bond strength.
				const extraTypes = buildCustomRegistry(this.plugin.settings.customRelationshipTypes);
				const renderChips = (host: HTMLElement, rels: RelationLine[]): void => {
					const relChips = host.createDiv({ cls: 'sg-detail-relations' });
					for (const rel of rels) {
						const chip = relChips.createDiv({ cls: 'sg-detail-rel-chip' });
						// A chip naming a real Codex entry opens it (a div, not a <button>:
						// Obsidian squeezes buttons onto one line). Others stay plain.
						const dest = this.app.metadataCache.getFirstLinkpathDest(rel.target, file.path);
						if (dest?.extension === 'md' && kindForFile(this.app, dest)) {
							chip.addClass('sg-detail-rel-chip--link');
							chip.setAttrs({ role: 'button', tabindex: '0', 'aria-label': t('codex.detail.openEntry', { name: dest.basename }) });
							const open = () => {
								this.cameFrom.push(file.path);
								this.detailPath = dest.path;
								void this.renderAll();
							};
							chip.addEventListener('click', open);
							chip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
						}
						chip.createDiv({ cls: 'sg-detail-rel-avatar', text: rel.target.charAt(0).toUpperCase() });
						const relInfo = chip.createDiv({ cls: 'sg-detail-rel-info' });
						relInfo.createSpan({ cls: 'sg-detail-rel-name', text: rel.target });
						if (rel.label) relInfo.createSpan({ cls: 'sg-detail-rel-type', text: rel.label });
						const relType = classifyRelation(rel.label, extraTypes);
						if (relType.id !== RELATIONSHIP_TYPE_OTHER.id) {
							const bar = chip.createDiv({ cls: 'sg-detail-rel-bar' });
							bar.style.background = relType.color;
						}
						if (rel.intensity !== undefined) {
							const meter = chip.createDiv({ cls: 'sg-detail-rel-meter' });
							const fill = meter.createDiv({ cls: 'sg-detail-rel-meter-fill' });
							fill.style.width = `${rel.intensity * 10}%`;
							fill.style.background = relType.color;
							meter.setAttr('aria-label', t('codex.detail.bondStrengthAria', { intensity: rel.intensity }));
						}
					}
				};
				const { main: keyRels, other: otherRels } = partitionRelationLines(relations);
				const relSection = main.createDiv({ cls: 'sg-detail-section sg-detail-section--relations' });
				// Both groups: "Key relationships" + "Other relationships". One group: just "Relationships".
				if (keyRels.length > 0 && otherRels.length > 0) {
					relSection.createDiv({ cls: 'sg-detail-section-title', text: t('codex.detail.keyRelationships') });
					renderChips(relSection, keyRels);
					relSection.createDiv({ cls: 'sg-detail-section-title sg-detail-section-title--other', text: t('codex.detail.otherRelationships') });
					renderChips(relSection, otherRels);
				} else {
					relSection.createDiv({ cls: 'sg-detail-section-title', text: t('codex.detail.relationships') });
					renderChips(relSection, keyRels.length > 0 ? keyRels : otherRels);
				}
				// The chips replace the Relationships prose section; any free writing
				// in it that made no chip still shows here, so nothing disappears.
				for (const f of relProse) {
					const rest = nonRelationText(f.value);
					if (rest) await MarkdownRenderer.render(this.app, rest, relSection.createDiv({ cls: 'sg-detail-section-body sg-detail-rel-notes' }), file.path, this);
				}
			}
		}

		// Everything that isn't in Vitals gets its own titled section, in the same
		// section order the editor uses — this now includes non-prose custom fields
		// (a slider, a number, a dropdown…), not just textarea/list/table ones, so
		// a custom field's category actually decides where it shows up.
		const factIds = new Set(factFields.map((f) => f.id));
		const grouped = groupFieldsIntoSections(kind, fields);
		const detailFields: CharacterField[] = [];
		for (const section of grouped) {
			for (const f of section.fields) {
				if (factIds.has(f.id) || nameLabels.includes(builtInLabelOf(f)) || f === quoteField || heroLabels.has(builtInLabelOf(f))) continue;
				detailFields.push(f);
			}
		}
		const blockFields = fields.filter(isBlock);
		for (const f of blockFields) if (!detailFields.includes(f)) detailFields.push(f);

		if (detailFields.every((f) => !f.value.trim()) && heroFieldSpecs.every((h) => !fields.find((f) => builtInLabelOf(f) === h.label)?.value.trim()) && factFields.length === 0) {
			main.createDiv({ cls: 'sg-detail-empty', text: t('codex.detail.emptySheet') });
		}

		for (const f of detailFields) {
			if (!f.value.trim()) continue;
			if (relProse.some((r) => r.id === f.id)) continue;
			// An old key next to the one Plotverk writes ("Voice Mannerisms" beside
			// "Voice & Mannerisms") with the same text: show it once.
			if (isEchoOfEarlierField(f, detailFields.slice(0, detailFields.indexOf(f)))) continue;
			const sec = main.createDiv({ cls: 'sg-detail-section' });
			if (f.config?.tint) sec.setAttr('data-tint', f.config.tint);
			const secTitle = sec.createDiv({ cls: 'sg-detail-section-title', text: f.label });
			if (f.prompt) secTitle.setAttr('title', f.prompt);
			const bodyEl = sec.createDiv({ cls: 'sg-detail-section-body' });
			if (f.type === 'textarea') {
				await MarkdownRenderer.render(this.app, f.value, bodyEl, file.path, this);
			} else {
				renderFieldWidget(bodyEl, f, 'read', { app: this.app, onChange: () => {} });
			}
		}

		// The setups this entry is part of, and the scenes it is mentioned in.
		await this.renderSheetSetupLines(main, file, parsed.name);
	}

	private async renderSheetSetupLines(main: HTMLElement, file: TFile, name: string): Promise<void> {
		const gen = this._renderGen;
		const id = this.plugin.referenceIndex.getEntityIdForPath(file.path);
		const root = this.plugin.entityIndex.rootFor(file.path);
		if (!id || root === null) return;
		const lookups = await this.plugin.setupPlaces.lookups(root, { series: true });
		if (gen !== this._renderGen || !main.isConnected) return;
		renderSheetLines(main, {
			app: this.app,
			file,
			name,
			entityId: id,
			root,
			bookEntities: this.plugin.entityIndex.entriesFor(file.path),
			lookups,
			scenes: this.plugin.referenceIndex.getEntityScenes(id),
			openSetup: (sheet) => {
				this.cameFrom.push(file.path);
				this.detailPath = sheet.path;
				void this.renderAll();
			},
			openNote: (path) => void this.app.workspace.openLinkText(path, '', false),
		});
	}

	// ─── Images — one folded section on the sheet page ──────────────────────────

	/**
	 * "Images (N)": every picture in the sheet's own folder plus any picture the
	 * sheet shows, portrait first. Folded by default; all actions live inside.
	 */
	private renderImagesSection(page: HTMLElement, sheet: TFile): void {
		const gen = this._renderGen;
		const sec = page.createDiv({ cls: 'sg-detail-images' });
		const head = sec.createEl('button', { cls: 'sg-detail-images-head', attr: { type: 'button' } });
		const caret = head.createSpan({ cls: 'sg-detail-images-caret' });
		const title = head.createSpan({ cls: 'sg-detail-images-title', text: t('codex.images.title', { count: '…' }) });
		const body = sec.createDiv({ cls: 'sg-detail-images-body' });
		const applyOpen = () => {
			caret.empty();
			setPhosphorIcon(caret, this.imagesOpen ? 'caret-down' : 'caret-right', this.imagesOpen ? '▾' : '▸');
			head.setAttr('aria-expanded', String(this.imagesOpen));
			body.toggle(this.imagesOpen);
		};
		applyOpen();
		head.addEventListener('click', () => { this.imagesOpen = !this.imagesOpen; applyOpen(); });

		void listSheetImages(this.app, sheet).then(async ({ images, portrait }) => {
			// What Remove may do to each picture: trash it, only take it off the sheet, or nothing.
			const removals = await Promise.all(images.map((img) => removalFor(this.app, sheet, img)));
			if (gen !== this._renderGen) return;
			title.setText(t('codex.images.title', { count: images.length }));

			const actions = body.createDiv({ cls: 'sg-detail-images-actions' });
			const addBtn = actions.createEl('button', { cls: 'sg-detail-action sg-detail-images-add', attr: { type: 'button' } });
			setPhosphorIcon(addBtn.createSpan(), 'image', '+');
			addBtn.createSpan({ text: t('codex.images.add') });
			addBtn.addEventListener('click', () => {
				// Open in its editor tab: add the pictures there (bring it forward
				// before any file is picked, so none is chosen for nothing).
				const editing = findSheetEditorLeaf(this.app, sheet.path);
				if (editing) {
					void this.app.workspace.revealLeaf(editing);
					return;
				}
				const picker = createEl('input');
				picker.type = 'file';
				picker.accept = 'image/*';
				picker.multiple = true;
				picker.onchange = () => {
					const files = Array.from(picker.files ?? []);
					if (files.length > 0) void this.addImagesToSheet(sheet, files);
				};
				picker.click();
			});
			if (Platform.isMobile) {
				// Phones only offer Paste on something editable: a box that takes a
				// pasted picture and nothing else (no keyboard pops up).
				const box = actions.createDiv({
					cls: 'sg-detail-images-paste',
					attr: { contenteditable: 'true', inputmode: 'none', role: 'textbox', 'aria-label': t('codex.images.pasteHintMobile'), 'data-placeholder': t('codex.images.pasteHintMobile') },
				});
				box.addEventListener('beforeinput', (e) => e.preventDefault());
				box.addEventListener('input', () => box.empty());
			} else {
				actions.createSpan({ cls: 'sg-detail-images-hint', text: t('codex.images.pasteHint') });
			}

			if (images.length === 0) {
				body.createDiv({ cls: 'sg-detail-images-empty', text: t('codex.images.empty') });
				return;
			}
			const grid = body.createDiv({ cls: 'sg-detail-images-grid' });
			for (const img of images) {
				const tile = grid.createDiv({ cls: 'sg-detail-image' });
				const open = tile.createEl('button', { cls: 'sg-detail-image-open', attr: { type: 'button', 'aria-label': t('codex.images.open', { name: img.name }), title: img.name } });
				open.createEl('img', { attr: { src: this.app.vault.getResourcePath(img), alt: img.name, loading: 'lazy' } });
				open.addEventListener('click', () => void openOrReveal(this.app, img));
				const isPortrait = portrait?.path === img.path;
				if (isPortrait) tile.createDiv({ cls: 'sg-detail-image-badge', text: t('codex.images.portrait') });
				tile.createDiv({ cls: 'sg-detail-image-name', text: img.name });
				const btns = tile.createDiv({ cls: 'sg-detail-image-btns' });
				if (!isPortrait) {
					const use = btns.createEl('button', { cls: 'sg-detail-image-btn', text: t('codex.images.usePortrait'), attr: { type: 'button' } });
					use.addEventListener('click', () => void this.runImageAction(sheet, () => useAsPortrait(this.app, sheet, img)));
				}
				const how = removals[images.indexOf(img)];
				if (!how) continue; // only used inside the sheet's writing: edit the text to remove it
				const remove = btns.createEl('button', { cls: 'sg-detail-image-btn sg-detail-image-btn--remove', text: t('codex.images.remove'), attr: { type: 'button' } });
				remove.addEventListener('click', () => {
					new ConfirmModal(
						this.app,
						t(how === 'trash' ? 'codex.images.confirm.trash' : 'codex.images.confirm.unlink', { name: img.name }),
						how === 'trash' ? t('codex.images.remove') : t('codex.images.confirm.unlinkButton'),
						() => void this.runImageAction(sheet, () => removeSheetImage(this.app, sheet, img, how)),
					).open();
				});
			}
		});
	}

	private async runImageAction(sheet: TFile, action: () => Promise<void>): Promise<void> {
		// The sheet is open in its editor tab, whose Save would write over this:
		// bring that tab forward instead (pictures can be added there too).
		const editing = findSheetEditorLeaf(this.app, sheet.path);
		if (editing) {
			await this.app.workspace.revealLeaf(editing);
			return;
		}
		try {
			await action();
		} catch (err) {
			new Notice(t('codex.images.notice.actionFailed', { msg: err instanceof Error ? err.message : '' }));
		}
		this.imagesOpen = true;
		void this.renderAll();
	}

	/**
	 * Save pictures for a sheet. The first picture a sheet ever gets becomes
	 * its portrait; one saved outside the sheet's folder ("Follow Obsidian")
	 * is put on the sheet so the gallery still finds it.
	 */
	private async addImagesToSheet(sheet: TFile, files: File[]): Promise<void> {
		await this.runImageAction(sheet, async () => {
			const target = targetForSheet(this.app, sheet);
			let { portrait } = await listSheetImages(this.app, sheet);
			for (const f of files) {
				const created = await saveImageForSheet(this.app, f, target);
				if (!portrait) {
					await useAsPortrait(this.app, sheet, created);
					portrait = created;
				} else if (!isSheetOwnImage(this.app, sheet, created)) {
					await appendSheetImage(this.app, sheet, created);
				}
				new Notice(t('codex.images.notice.added', { name: created.name }));
			}
		});
	}

	/** A paste of pictures while this view shows a sheet adds them to it. Typing fields keep their own paste. */
	private handleImagePaste(e: ClipboardEvent): void {
		if (!this.detailPath || this.app.workspace.getActiveViewOfType(StorygridCodexView) !== this) return;
		// Never while a dialog is open or this sheet's editor tab is (the sheet
		// editor would then save over it), and only from inside this view or with
		// nothing focused at all.
		if (this.containerEl.doc.querySelector('.modal-container')) return;
		if (isSheetOpenInEditor(this.app, this.detailPath)) return;
		const rawTarget = e.target as Node | null;
		const target = rawTarget?.instanceOf(HTMLElement) ? rawTarget : null;
		if (target && target !== this.containerEl.doc.body && !this.containerEl.contains(target)) return;
		const inPasteBox = !!target?.closest('.sg-detail-images-paste');
		if (!inPasteBox && target && (target.isContentEditable || target.closest('input, textarea'))) return;
		const files = imagesFromDataTransfer(e.clipboardData);
		if (files.length === 0) return;
		const sheet = this.app.vault.getAbstractFileByPath(this.detailPath);
		if (!(sheet instanceof TFile)) return;
		e.preventDefault();
		void this.addImagesToSheet(sheet, files);
	}

	/** Render a single line of markdown (wikilinks, emphasis) inline. */
	private renderInline(el: HTMLElement, md: string, sourcePath: string): void {
		void MarkdownRenderer.render(this.app, md, el, sourcePath, this).then(() => {
			// Unwrap the single <p> Obsidian wraps a one-liner in, so it sits inline
			const p = el.querySelector(':scope > p');
			if (p && el.childElementCount === 1) {
				el.replaceChildren(...Array.from(p.childNodes));
			}
		});
	}

	/** Whether the Story Tree reads any family line to or from this entry: every sheet in the project, read the way the tree reads them. */
	private async hasFamilyInProject(projectRoot: string, path: string): Promise<boolean> {
		const jobs: Array<Promise<RelEntity | null>> = [];
		for (const kind of getCodexKindOrder()) {
			for (const info of this.plugin.entityIndex.listShared(projectRoot, kind)) {
				jobs.push(this.app.vault.cachedRead(info.file).then((text) => {
					const parsed = parseEntityDocument(text, info.file.basename);
					return { path: info.file.path, name: info.file.basename, kind, sections: fieldsToRelationSections(parsed.fields) };
				}).catch(() => null));
			}
		}
		const entities = (await Promise.all(jobs)).filter((e): e is RelEntity => e !== null);
		return hasFamilyTie(path, buildRelationGraph(entities, buildCustomRegistry(this.plugin.settings.customRelationshipTypes)));
	}

	private showDetailMenu(e: MouseEvent, entity: EntityInfo): void {
		const menu = new Menu();
		menu.addItem((item) => item.setTitle(t('codex.menu.editSheet')).setIcon('pencil')
			.onClick(() => this.editEntity(entity)));
		menu.addItem((item) => item.setTitle(t('codex.menu.openInNewTab')).setIcon('file-plus')
			.onClick(() => this.openEntryInNewTab(entity)));
		menu.addItem((item) => item.setTitle(t('codex.menu.openAsNote')).setIcon('file-text')
			.onClick(() => openOrReveal(this.app, entity.file, { state: { mode: 'preview' } })));
		menu.addItem((item) => item.setTitle(t('codex.menu.rename')).setIcon('pencil')
			.onClick(() => {
				new TextPromptModal(this.app, t('codex.rename.title', { name: entity.name }), entity.name, (newName) => { runSafely((async () => {
					if (!newName || newName === entity.name) return;
					try {
						if (await renameEntitySheet(this.app, entity.file, newName) === 'taken') {
							new Notice(t('codex.notice.nameTaken', { name: newName }));
							return;
						}
						this.detailPath = entity.file.path;
					} catch (err) {
						new Notice(t('codex.notice.renameFailed', { msg: err instanceof Error ? err.message : '' }));
					}
				})()); }).open();
			}));
		menu.addSeparator();
		menu.addItem((item) => item.setTitle(t('common.delete')).setIcon('trash')
			.onClick(() => {
				this.confirmDeleteSheet(entity, () => {
					this.detailPath = null;
					void this.renderAll();
				});
			}));
		menu.showAtMouseEvent(e);
	}

	private renderNoProjects(el: HTMLElement): void {
		const empty = el.createDiv({ cls: 'sg-codex-empty-state' });
		const icon = empty.createDiv({ cls: 'sg-codex-empty-icon' });
		setPhosphorIcon(icon, 'books', '◆');
		empty.createEl('h2', { text: t('codex.noProjects.title') });
		empty.createEl('p', { text: t('codex.noProjects.desc') });
		const btn = empty.createEl('button', { cls: 'sg-codex-btn sg-codex-btn--primary', text: t('codex.noProjects.cta') });
		btn.addEventListener('click', () => { runSafely(this.plugin.createNewGrid()); });
	}

	private renderIntro(parent: HTMLElement): void {
		const key = 'codex';
		if (this.plugin.settings.dismissedIntros?.[key]) return;
		const bar = parent.createDiv({ cls: 'sg-tab-intro' });
		bar.createSpan({
			cls: 'sg-tab-intro-text',
			text: t('codex.intro.text'),
		});
		const closeBtn = bar.createEl('button', { cls: 'sg-tab-intro-close', text: '×' });
		closeBtn.setAttribute('aria-label', t('codex.intro.dismissAria'));
		closeBtn.addEventListener('click', () => {
			if (!this.plugin.settings.dismissedIntros) this.plugin.settings.dismissedIntros = {};
			this.plugin.settings.dismissedIntros[key] = true;
			void this.plugin.saveSettings();
			bar.classList.add('sg-tab-intro--fade');
			window.setTimeout(() => bar.remove(), 350);
		});
	}

	private renderHeader(el: HTMLElement, project: StoryProject): void {
		const header = el.createDiv({ cls: 'sg-codex-header pv-bar' });
		// Phones: two lines — title (project name small beneath it) + plain shortcut
		// icons, then a full-width search field. Computer/tablet: the white top bar —
		// screen name (opens the screen menu) · book name · search · the one main button.
		const phone = Platform.isPhone;
		if (phone) header.addClass('sg-codex-header--phone');

		if (phone) {
			const titleWrap = header.createDiv({ cls: 'sg-codex-title-wrap' });
			const titleIcon = titleWrap.createSpan({ cls: 'sg-codex-title-icon' });
			setPhosphorIcon(titleIcon, 'books', '◆');
			const titleText = titleWrap.createDiv({ cls: 'sg-codex-title-text' });
			titleText.createEl('h2', { cls: 'sg-codex-title', text: t('codex.title') });
			// Project name — read-only; active project is set from the Dashboard only
			titleText.createSpan({ cls: 'sg-codex-project-name', text: project.name });
		} else {
			renderScreenTitle(header, this.plugin, 'codex', {
				projectRoot: project.rootPath, gridFile: project.gridFiles[0], bookName: project.name,
			});
			header.createDiv({ cls: 'pv-bar-spacer' });
		}

		// Search
		const searchWrap = header.createDiv({ cls: 'sg-codex-search' });
		const searchIcon = searchWrap.createSpan({ cls: 'sg-codex-search-icon' });
		setPhosphorIcon(searchIcon, 'magnifying-glass', '◆');
		const searchInput = searchWrap.createEl('input', {
			type: 'text',
			placeholder: t('codex.header.searchPlaceholder'),
		});
		searchInput.value = this.searchQuery;
		searchInput.addEventListener('input', () => {
			this.searchQuery = searchInput.value;
			const body = this.contentEl.querySelector('.sg-codex-body');
			if (body?.instanceOf(HTMLElement)) {
				body.empty();
				this.renderSidebar(body, project);
				this.renderGallery(body, project);
				const refocus = this.contentEl.querySelector('.sg-codex-search input');
				if (refocus?.instanceOf(HTMLInputElement)) {
					refocus.value = this.searchQuery;
				}
			}
		});

		if (phone) {
			// Phones keep their shortcut icons (the Writing Desk is often folded away there).
			// "Open Codex" is left out here: it would open the page you are already on.
			const quickLaunch = header.createDiv({ cls: 'sg-quicklaunch-row' });
			this.plugin.renderQuickLaunchRow(quickLaunch, 'panel', project.gridFiles[0], ['codex']);
			return;
		}

		// The one main button: "New Character" / "New Place" / … for the kind on screen.
		const spec = getKindSpec(this.activeKind);
		const newBtn = header.createEl('button', { cls: 'sg-codex-btn sg-codex-btn--primary' });
		setPhosphorIcon(newBtn.createSpan(), 'plus', '+');
		newBtn.createSpan({ text: t('codex.gallery.newEntity', { singular: spec.singular }) });
		newBtn.addEventListener('click', () => this.createEntity(project, this.activeKind));
	}

	private renderSidebar(body: HTMLElement, project: StoryProject): void {
		if (Platform.isPhone) return; // phones use the menu button + sheet instead
		const sidebar = body.createDiv({ cls: 'sg-codex-sidebar' });
		this.renderNavTree(sidebar, project);
	}

	/** The group → kind tree, shared by the desktop sidebar and the phone sheet. `onPick` runs before the re-render when a kind is chosen. */
	private renderNavTree(sidebar: HTMLElement, project: StoryProject, onPick?: () => void): void {
		for (const group of getCodexGroups()) {
			// Open only if the user opened it. Deliberately NOT force-opened for
			// the active kind — that made the selected group impossible to fold.
			const open = this.expandedGroups.has(group.id);

			const groupEl = sidebar.createDiv({ cls: 'sg-codex-nav-group' });
			if (!open) groupEl.addClass('is-collapsed');
			// Setups sits apart from the world categories below it.
			if (group.id === 'setups') groupEl.addClass('sg-codex-nav-group--apart');

			const head = groupEl.createDiv({ cls: 'sg-codex-nav-group-head' });
			head.setAttribute('role', 'button');
			head.setAttribute('tabindex', '0');
			head.setAttribute('aria-expanded', String(open));
			// The group's info line doubles as the hover tooltip.
			head.setAttribute('title', t('codex.sidebar.groupTooltip', { label: group.label, info: group.info }));

			const groupIcon = head.createSpan({ cls: 'sg-codex-nav-group-icon' });
			setPhosphorIcon(groupIcon, group.icon, group.fallbackIcon);
			head.createSpan({ cls: 'sg-codex-nav-group-label', text: group.label });
			const caret = head.createSpan({ cls: 'sg-codex-nav-group-caret' });
			setPhosphorIcon(caret, open ? 'caret-down' : 'caret-right', open ? '▾' : '▸');

			const toggleGroup = () => {
				if (this.expandedGroups.has(group.id)) this.expandedGroups.delete(group.id);
				else this.expandedGroups.add(group.id);
				// Redraw just this tree — a full renderAll blanks the page while it re-scans
				// every grid, and on phones made the open sheet slide up again on each fold.
				sidebar.empty();
				this.renderNavTree(sidebar, project, onPick);
			};
			head.addEventListener('click', toggleGroup);
			head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup(); } });

			if (!open) continue;

			const kidsEl = groupEl.createDiv({ cls: 'sg-codex-nav-group-kinds' });
			for (const kind of group.kinds) {
				const spec = getKindSpec(kind);
				const count = this.plugin.entityIndex.listShared(project.rootPath, kind).length;

				const item = kidsEl.createDiv({ cls: 'sg-codex-nav-item' });
				item.setAttribute('role', 'button');
				item.setAttribute('tabindex', '0');
				item.setAttribute('title', t('codex.sidebar.kindTooltip', { plural: spec.plural, tagline: spec.tagline }));
				if (kind === this.activeKind) item.addClass('is-active');

				const icon = item.createSpan({ cls: 'sg-codex-nav-icon' });
				setPhosphorIcon(icon, spec.icon, spec.fallbackIcon);
				item.createSpan({ cls: 'sg-codex-nav-label', text: spec.plural });
				if (count > 0) item.createSpan({ cls: 'sg-codex-nav-count', text: String(count) });

				const activateKind = () => { onPick?.(); this.activeKind = kind; this.viewMode = this.defaultViewModeForKind(kind); void this.renderAll(); };
				item.addEventListener('click', activateKind);
				item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') activateKind(); });
			}
		}
	}

	/** Phone section head: the gear (card / list view) and the filled + (new sheet). */
	private renderPhoneHeadButtons(sectionHead: HTMLElement, project: StoryProject, spec: ReturnType<typeof getKindSpec>): void {
		const cog = sectionHead.createEl('button', {
			cls: 'sg-codex-phone-box',
			attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-label': t('codex.gallery.viewOptions') },
		});
		setPhosphorIcon(cog, 'gear', '⚙');
		cog.addEventListener('click', () => {
			const menu = new Menu();
			menu.addItem((item) => item.setTitle(t('codex.gallery.cardView')).setIcon('layout-grid').setChecked(this.viewMode === 'tiles')
				.onClick(() => { this.viewMode = 'tiles'; void this.renderAll(); }));
			menu.addItem((item) => item.setTitle(t('codex.gallery.listView')).setIcon('list').setChecked(this.viewMode === 'list')
				.onClick(() => { this.viewMode = 'list'; void this.renderAll(); }));
			menu.addItem((item) => item.setTitle(t('codex.gallery.tableView')).setIcon('table').setChecked(this.viewMode === 'table')
				.onClick(() => { this.viewMode = 'table'; void this.renderAll(); }));
			if (this.viewMode === 'table') {
				menu.addSeparator();
				menu.addItem((item) => item.setTitle(t('codex.table.columnsMenu')).setIcon('sliders-horizontal')
					.onClick(() => this.openColumnsPicker()));
			}
			const r = cog.getBoundingClientRect();
			menu.showAtPosition({ x: r.right, y: r.bottom + 4 });
		});

		const plus = sectionHead.createEl('button', {
			cls: 'sg-codex-phone-box sg-codex-phone-box--primary',
			attr: { type: 'button', 'aria-label': t('codex.gallery.newEntity', { singular: spec.singular }) },
		});
		setPhosphorIcon(plus, 'plus', '+');
		plus.addEventListener('click', () => this.createEntity(project, this.activeKind));
	}

	/**
	 * A series whose books still keep sheets of their own. The first time: what
	 * was found, why, and what the writer can choose. After that one quiet line,
	 * until it is put away. Nothing moves from here.
	 */
	private renderGatherOffer(gallery: HTMLElement, project: StoryProject): void {
		if (staysWithBook(this.activeKind)) return;
		const seriesId = this.plugin.gather.scopeFor(project.rootPath)?.seriesId;
		const settings = this.plugin.settings;
		if (!seriesId || settings.gatherOfferHidden?.includes(seriesId)) return;
		// Nothing that could move: everything works as it is, so nothing to say.
		const { movable } = this.plugin.gather.split(project.rootPath);
		if (movable === 0) return;
		const first = !settings.gatherExplained?.includes(seriesId);
		// The explanation can be taller than the Table view: let the page scroll.
		gallery.toggleClass('sg-codex-gallery--explained', first);
		const line = gallery.createDiv({ cls: `sg-codex-gather${first ? ' sg-codex-gather--first' : ''}` });
		const words = line.createDiv({ cls: 'sg-codex-gather-text' });
		if (first) {
			words.createEl('h4', { text: t('gather.first.title') });
			for (const text of this.plugin.gather.explanation(project.rootPath)) words.createEl('p', { text });
		} else {
			words.setText(movable === 1 ? t('gather.offer.one') : t('gather.offer', { count: movable }));
		}
		const buttons = line.createDiv({ cls: 'sg-codex-gather-buttons' });
		buttons.createEl('button', { cls: 'sg-codex-btn', text: t('gather.offer.see') })
			.addEventListener('click', () => {
				this.plugin.gather.markExplained(project.rootPath);
				if (first) {
					// Read once: the quiet line takes its place.
					const next = line.nextSibling;
					line.remove();
					this.renderGatherOffer(gallery, project);
					const quiet = gallery.lastElementChild;
					if (quiet?.hasClass('sg-codex-gather')) gallery.insertBefore(quiet, next);
				}
				new GatherModal(this.app, this.plugin.gather, project.rootPath).open();
			});
		buttons.createEl('button', { cls: 'sg-codex-gather-later', text: first ? t('gather.first.leave') : t('gather.offer.later') })
			.addEventListener('click', () => {
				this.plugin.gather.markExplained(project.rootPath);
				gallery.removeClass('sg-codex-gallery--explained');
				(this.plugin.settings.gatherOfferHidden ??= []).push(seriesId);
				runSafely(this.plugin.saveSettingsQuiet());
				line.remove();
				new Notice(t('gather.offer.hidden'));
			});
	}

	private renderGallery(body: HTMLElement, project: StoryProject): void {
		const spec = getKindSpec(this.activeKind);
		// A previous render's scroller (if any) is now detached — tear it down.
		this.galleryScroller?.destroy();
		this.galleryScroller = null;
		this.galleryResizeObserver?.disconnect();
		this.galleryResizeObserver = null;
		if (this.galleryResizeTimer) { window.clearTimeout(this.galleryResizeTimer); this.galleryResizeTimer = null; }
		const gallery = body.createDiv({ cls: 'sg-codex-gallery' });

		// Section header
		const sectionHead = gallery.createDiv({ cls: 'sg-codex-section-head' });
		if (Platform.isPhone) {
			// Phones: ☰ · Characters 13 · ⚙ · + — four same-sized boxes on one line,
			// the tagline on its own line below. Desktop/tablet keep the full row.
			sectionHead.addClass('sg-codex-section-head--phone');
			this.renderPhoneNavButton(sectionHead, spec);
			const headText = sectionHead.createDiv({ cls: 'sg-codex-section-head-text' });
			const h3 = headText.createEl('h3', { text: spec.plural });
			const count = this.plugin.entityIndex.listShared(project.rootPath, this.activeKind).length;
			if (count > 0) h3.createSpan({ cls: 'sg-codex-section-count', text: String(count) });

			// The Setups board has no card/list choice and one way to add (the add line
			// below), so it shows neither the gear nor the +.
			if (this.activeKind !== SETUP_KIND) this.renderPhoneHeadButtons(sectionHead, project, spec);

			gallery.createEl('p', { cls: 'sg-codex-section-tagline sg-codex-section-tagline--phone', text: spec.tagline });
		}
		const headText = Platform.isPhone ? null : sectionHead.createDiv({ cls: 'sg-codex-section-head-text' });
		headText?.createEl('h3', { text: spec.plural });
		headText?.createEl('p', { cls: 'sg-codex-section-tagline', text: spec.tagline });

		// View mode toggle (desktop/tablet; phones have the cog and + above).
		// On a computer it shares a corner with the table's Columns button.
		const tools = Platform.isPhone ? sectionHead : sectionHead.createDiv({ cls: 'sg-codex-section-tools' });
		// The kind's columns, known before the Columns button or window needs them (even with no sheets yet).
		if (this.viewMode === 'table' && this.activeKind !== SETUP_KIND) this.refreshTableGroups(project);
		if (!Platform.isPhone && this.viewMode === 'table' && this.activeKind !== SETUP_KIND) {
			const colsBtn = tools.createEl('button', {
				cls: 'sg-codex-cols-btn',
				attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': String(!!this.colsPop) },
			});
			setPhosphorIcon(colsBtn.createSpan({ cls: 'sg-codex-cols-btn-icon' }), 'sliders-horizontal', '≡');
			colsBtn.createSpan({ text: t('codex.table.columns') });
			colsBtn.addEventListener('click', () => {
				if (this.colsPop) this.closeColumnsPicker(true);
				else this.openColumnsPicker();
			});
			this.colsBtn = colsBtn;
		}
		const viewToggle = tools.createDiv({ cls: 'sg-codex-view-toggle' });
		if (Platform.isPhone) viewToggle.hide();
		const tileBtn = viewToggle.createEl('button', {
			cls: 'sg-codex-view-btn' + (this.viewMode === 'tiles' ? ' is-active' : ''),
			title: t('codex.gallery.cardView'),
			attr: { 'aria-label': t('codex.gallery.cardView') },
		});
		setPhosphorIcon(tileBtn, GRID_VIEW_ICON, '⊞');
		const listBtn = viewToggle.createEl('button', {
			cls: 'sg-codex-view-btn' + (this.viewMode === 'list' ? ' is-active' : ''),
			title: t('codex.gallery.listView'),
			attr: { 'aria-label': t('codex.gallery.listView') },
		});
		// 'rows', not 'list': the ☰ list glyph is the phone menu button's symbol.
		setPhosphorIcon(listBtn, 'rows', '≡');
		const tableBtn = viewToggle.createEl('button', {
			cls: 'sg-codex-view-btn' + (this.viewMode === 'table' ? ' is-active' : ''),
			title: t('codex.gallery.tableView'),
			attr: { 'aria-label': t('codex.gallery.tableView') },
		});
		setPhosphorIcon(tableBtn, 'table', '▦');
		tileBtn.addEventListener('click', () => { this.viewMode = 'tiles'; void this.renderAll(); });
		listBtn.addEventListener('click', () => { this.viewMode = 'list'; void this.renderAll(); });
		tableBtn.addEventListener('click', () => { this.viewMode = 'table'; void this.renderAll(); });
		// A refresh while the Columns window is open: fresh columns, and placed
		// under the button again now that the whole row is laid out.
		if (this.colsPop) {
			this.colsBtn?.setAttr('aria-expanded', 'true');
			this.fillColumnsPicker(this.colsPop);
			this.positionColumnsPicker();
		}

		// The "New …" button sits in the top bar (computer/tablet); phones use the + above.

		this.renderGatherOffer(gallery, project);

		// Setups: the board (three stages) instead of a gallery.
		if (this.activeKind === SETUP_KIND) {
			viewToggle.hide();
			const title = sectionHead.querySelector('h3');
			if (title) renderSetupsExplainer(title, gallery);
			this.renderQuickAdd(gallery, project);
			void this.renderSetupsBoard(gallery.createDiv({ cls: 'sg-setup-board-host' }), project).catch(reportError);
			return;
		}

		// Entities (filtered by search)
		let entities = this.plugin.entityIndex.listShared(project.rootPath, this.activeKind);
		const q = this.searchQuery.trim().toLowerCase();
		if (q) {
			entities = entities.filter(
				(e) =>
					e.name.toLowerCase().includes(q) ||
					e.facts.some((fact) => fact.value.toLowerCase().includes(q))
			);
		}

		// Table view: one row per sheet, a column per short fact (Places too, as flat rows).
		if (this.viewMode === 'table' && entities.length > 0) {
			if (spec.displayShape === 'row') this.renderQuickAdd(gallery, project);
			this.renderTable(gallery, entities, this.plugin.entityIndex.listShared(project.rootPath, this.activeKind));
			return;
		}

		// Locations are a hierarchy — render them as a tree unless searching
		// (search results read better as a flat gallery of matches)
		if (this.activeKind === 'location' && !q && entities.length > 0) {
			this.renderLocationTree(gallery, project, entities);
			return;
		}

		// Dense-row kinds get a one-line quick-add instead of opening the full modal
		if (spec.displayShape === 'row') {
			this.renderQuickAdd(gallery, project);
		}

		const grid = gallery.createDiv({
			cls: `sg-codex-grid sg-codex-grid--${this.viewMode}`,
		});
		const portraitGrid = this.viewMode === 'tiles' && isPortraitKind(this.activeKind);
		if (portraitGrid) grid.addClass('sg-codex-grid--portrait');

		if (entities.length === 0) {
			const empty = grid.createDiv({ cls: 'sg-codex-gallery-empty' });
			// Ghost preview — the real card markup, faded and inert, so a
			// first-time visitor sees the destination before doing anything.
			// Only built for characters: they're the kind every writer starts
			// with, and the portrait-card shape reads clearly even faded.
			if (!q && this.activeKind === 'character') {
				this.renderGhostCharacterCard(empty);
			} else if (!q) {
				const icon = empty.createDiv({ cls: 'sg-codex-empty-icon' });
				setPhosphorIcon(icon, spec.icon, spec.fallbackIcon);
			}
			empty.createEl('p', {
				text: q
					? t('codex.gallery.emptySearch', { plural: spec.plural.toLowerCase(), query: this.searchQuery })
					: t('codex.gallery.emptyState', { plural: spec.plural.toLowerCase(), tagline: spec.tagline }),
			});
			if (!q) {
				const btn = empty.createEl('button', { cls: 'sg-codex-btn sg-codex-btn--primary', text: t('codex.gallery.createFirst', { singular: spec.singular.toLowerCase() }) });
				btn.addEventListener('click', () => this.createEntity(project, this.activeKind));
			}
			return;
		}

		// Large list collections are windowed: only the rows near the viewport
		// are in the DOM, so a 2000-entry kind costs the same as a small one.
		if (this.viewMode === 'list' && entities.length > VIRTUALIZE_MIN) {
			grid.addClass('is-virtualized');
			if (Platform.isMobile) grid.addClass('is-mobile');
			const rowH = Platform.isMobile ? VIRTUAL_ROW_H_MOBILE : VIRTUAL_ROW_H;
			const overscan = Platform.isMobile ? VIRTUAL_OVERSCAN_MOBILE : VIRTUAL_OVERSCAN;
			const gen = this._renderGen;
			this.galleryScroller = new VirtualScroller({
				scrollEl: gallery,
				contentEl: grid,
				count: entities.length,
				itemH: rowH,
				columns: 1,
				overscan,
				isStale: () => gen !== this._renderGen,
				renderSlice: (start, end) => {
					for (let i = start; i <= end; i++) this.renderEntityCard(grid, entities[i]);
					this.wireCardRoving(grid, '.sg-codex-card');
				},
			});
			return;
		}

		// Large tile grids are also windowed. Column count is derived from the
		// container width (clientWidth forces a layout flush so the value is live).
		// We then lock grid-template-columns to a fixed track count so the VirtualScroller's
		// slice-plus-padding approach works correctly — auto-fill would reflow unpredictably
		// as the number of rendered cards changes.
		if (this.viewMode === 'tiles' && entities.length > VIRTUALIZE_MIN) {
			const containerW = grid.clientWidth || gallery.clientWidth || 700;
			const minW = portraitGrid ? VIRTUAL_CARD_MIN_W_PORTRAIT : VIRTUAL_CARD_MIN_W;
			const cols = Math.max(1, Math.floor((containerW + VIRTUAL_CARD_GAP) / (minW + VIRTUAL_CARD_GAP)));
			grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
			const cardH = portraitGrid
				? (Platform.isMobile ? VIRTUAL_CARD_H_PORTRAIT_MOBILE : VIRTUAL_CARD_H_PORTRAIT)
				: (Platform.isMobile ? VIRTUAL_CARD_H_MOBILE : VIRTUAL_CARD_H);
			const rowH = cardH + VIRTUAL_CARD_GAP;
			const overscan = Platform.isMobile ? VIRTUAL_OVERSCAN_MOBILE : VIRTUAL_OVERSCAN;
			const gen = this._renderGen;
			grid.addClass('is-virtualized');
			if (Platform.isMobile) grid.addClass('is-mobile');
			// cols above is computed once from the container's current width, so
			// it goes stale on a window/pane resize — watch the gallery and
			// recompute (thresholded + debounced) when the width actually changes.
			this.galleryResizeObserver = new ResizeObserver((entries) => {
				const w = Math.round(entries[0]?.contentRect.width ?? 0);
				if (w === 0 || w === this.lastGalleryWidth) return;
				this.lastGalleryWidth = w;
				if (this.galleryResizeTimer) window.clearTimeout(this.galleryResizeTimer);
				this.galleryResizeTimer = window.setTimeout(() => void this.renderAll(), 400);
			});
			this.lastGalleryWidth = Math.round(containerW);
			this.galleryResizeObserver.observe(gallery);
			this.galleryScroller = new VirtualScroller({
				scrollEl: gallery,
				contentEl: grid,
				count: entities.length,
				itemH: rowH,
				columns: cols,
				overscan,
				isStale: () => gen !== this._renderGen,
				renderSlice: (start, end) => {
					for (let i = start; i <= end; i++) this.renderEntityCard(grid, entities[i]);
					this.wireCardRoving(grid, '.sg-codex-card');
				},
			});
			return;
		}

		for (const entity of entities) {
			this.renderEntityCard(grid, entity);
		}
		this.wireCardRoving(grid, '.sg-codex-card');
	}

	// ─── Table view ────────────────────────────────────────────────────────────

	/** The writer's saved columns for a kind, or undefined for the usual ones. */
	private savedTableColumns(kind: EntityKind): string[] | undefined {
		const saved = this.plugin.settings.codexTableColumns?.[kind];
		return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : undefined;
	}

	/** The columns now shown for the open kind, in order. */
	private currentTableColumnIds(): string[] {
		return shownColumns(this.activeKind, this.tableGroups, this.savedTableColumns(this.activeKind)).map((c) => c.id);
	}

	/** Remember a kind's columns (or forget them: back to the usual ones), then redraw the table and the window. */
	private saveTableColumns(kind: EntityKind, ids: string[] | null): void {
		const settings = this.plugin.settings;
		const next = { ...(settings.codexTableColumns ?? {}) };
		if (ids === null) delete next[kind];
		else next[kind] = ids;
		settings.codexTableColumns = next;
		// "Back to the usual columns" also brings back the fitted widths.
		if (ids === null && settings.codexTableWidths?.[kind]) {
			const widths = { ...settings.codexTableWidths };
			delete widths[kind];
			settings.codexTableWidths = widths;
		}
		runSafely(this.plugin.saveSettingsQuiet());
		this.tableRerender?.();
		if (this.colsPop) this.fillColumnsPicker(this.colsPop);
	}

	/** A column's name on its head and in the Columns window. */
	private tableColumnLabel(col: TableColumn): string {
		return col.id === SCENES_COLUMN ? t('codex.table.scenes') : col.label;
	}

	/** The columns the open kind offers. From every sheet of the kind, so a search never changes them. */
	private refreshTableGroups(project: StoryProject): void {
		const kind = this.activeKind;
		this.tableGroups = tableColumnGroups(kind, this.plugin.entityIndex.listShared(project.rootPath, kind).map((e) => {
			const cache = this.app.metadataCache.getFileCache(e.file);
			return {
				frontmatter: cache?.frontmatter ?? null,
				headings: (cache?.headings ?? []).filter((h) => h.level === 2).map((h) => h.heading),
			};
		}));
	}

	/** `allOfKind`: every sheet of the kind, unfiltered — column widths fit these, so typing in search never makes columns jump. */
	private renderTable(gallery: HTMLElement, entities: EntityInfo[], allOfKind: EntityInfo[]): void {
		const kind = this.activeKind;
		gallery.addClass('sg-codex-gallery--table');
		if (this.tableSortKind !== kind) {
			this.tableSort = { id: null, dir: 1 };
			this.tableSortKind = kind;
		}
		const host = gallery.createDiv({ cls: 'sg-codex-table-host' });
		const gen = this._renderGen;
		const draw = () => {
			if (gen !== this._renderGen || !host.isConnected) return;
			this.drawTable(host, kind, entities, allOfKind);
		};
		this.tableRerender = draw;
		draw();
		// The web fonts may still be loading: fit the widths again once they are in.
		const fonts = this.containerEl.doc.fonts;
		if (fonts && fonts.status !== 'loaded') runSafely(fonts.ready.then(() => draw()));
	}

	private drawTable(host: HTMLElement, kind: EntityKind, entities: EntityInfo[], allOfKind: EntityInfo[]): void {
		const spec = getKindSpec(kind);
		this.galleryScroller?.destroy();
		this.galleryScroller = null;
		// A sort or a column change redraws in place: keep the writer where they were.
		const oldFrame = host.querySelector<HTMLElement>('.sg-codex-table-frame');
		const keepLeft = oldFrame?.scrollLeft ?? 0;
		const keepTop = oldFrame?.scrollTop ?? 0;
		host.empty();

		const columns = shownColumns(kind, this.tableGroups, this.savedTableColumns(kind));
		if (this.tableSort.id && this.tableSort.id !== NAME_SORT && !columns.some((c) => c.id === this.tableSort.id)) {
			this.tableSort = { id: null, dir: 1 };
		}
		const words = { yes: t('codex.table.yes'), no: t('codex.table.no') };
		const rowOf = (entity: EntityInfo) => {
			const fm = this.app.metadataCache.getFileCache(entity.file)?.frontmatter ?? null;
			const cells = columns.map((col) => col.id === SCENES_COLUMN
				? String((this.appearanceIndex.get(entity.file.path) ?? []).length)
				: formatCell(cellRaw(col, fm), words));
			return { entity, cells };
		};
		const rows = entities.map(rowOf);
		const sort = this.tableSort;
		let ordered = rows;
		if (sort.id === NAME_SORT) {
			ordered = sortRows(rows, (r) => r.entity.name, false, sort.dir);
		} else if (sort.id) {
			const i = columns.findIndex((c) => c.id === sort.id);
			ordered = sortRows(rows, (r) => r.cells[i], columns[i].numeric, sort.dir);
		}

		// Every column as wide as what is in it, or as wide as the writer dragged
		// it. All rows share the same tracks so the columns line up; a filler
		// takes any room left. Wider than the frame: it scrolls sideways, the name stays put.
		const phone = Platform.isPhone;
		const savedWidths = this.plugin.settings.codexTableWidths?.[kind] ?? {};
		const savedWidth = (id: string): number | null => {
			const w = savedWidths[id];
			return typeof w === 'number' ? clampColumnWidth(w) : null;
		};
		const measure = this.textMeasurer();
		// Fitted to every sheet of the kind (the first 500 in their usual order),
		// never to a search result or a sort, so the columns stay put.
		const sample = (allOfKind.length > 0 ? allOfKind : entities).slice(0, 500).map(rowOf);
		const titleWidth = (label: string) => measure(label, 600, 13, 'sans') + 24; // + the sort arrow, its gap and a little room
		// Name cell: photo 30 + gap 11, padding 24, edge 1; on a computer also the pencil
		// (gap 11 + 28, or + 44 on a touch screen, where it is a full tap target).
		const coarse = this.containerEl.win.matchMedia('(hover: none) and (pointer: coarse)').matches;
		const nameExtra = 66 + (phone ? 0 : 11 + (coarse ? 44 : 28));
		const widths = [
			savedWidth(NAME_SORT) ?? fitColumnWidth(sample.map((r) => measure(r.entity.name, 600, 14, 'serif')), titleWidth(t('codex.table.name')), nameExtra, phone ? 180 : 300),
			...columns.map((c, i) => savedWidth(c.id)
				?? fitColumnWidth(sample.map((r) => measure(r.cells[i], 500, 13, 'sans')), titleWidth(this.tableColumnLabel(c)), 26, phone ? 200 : 280)),
		];
		const columnIds = [NAME_SORT, ...columns.map((c) => c.id)];

		const frame = host.createDiv({ cls: 'sg-codex-table-frame' });
		const table = frame.createDiv({
			cls: 'sg-codex-table',
			attr: { role: 'table', 'aria-label': spec.plural, 'aria-rowcount': String(ordered.length + 1) },
		});
		// Phones: "Swipe for more" under the table while it is wider than the screen.
		let swipe: HTMLElement | null = null;
		const applyWidths = () => {
			const total = widths.reduce((sum, w) => sum + w, 0);
			table.setCssProps({ '--sg-table-cols': columnTracks(widths), '--sg-table-min': `${total}px` });
			swipe?.toggle(total > frame.clientWidth);
		};
		applyWidths();

		// Column heads: click to sort (A–Z, Z–A, usual order); drag the edge to change the width.
		const head = table.createDiv({ cls: 'sg-codex-table-head', attr: { role: 'rowgroup' } });
		const headRow = head.createDiv({ cls: 'sg-codex-table-row sg-codex-table-row--head', attr: { role: 'row' } });
		const headCell = (index: number, label: string, numeric: boolean, extraCls = '') => {
			const id = columnIds[index];
			const on = sort.id === id;
			const cell = headRow.createDiv({
				cls: `sg-codex-table-cell sg-codex-table-th${extraCls}${numeric ? ' is-num' : ''}${on ? ' is-sorted' : ''}`,
				attr: { role: 'columnheader', 'aria-sort': on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none' },
			});
			const btn = cell.createEl('button', { cls: 'sg-codex-table-sort', attr: { type: 'button', title: t('codex.table.sortHint', { column: label }) } });
			btn.createSpan({ cls: 'sg-codex-table-th-label', text: label });
			setPhosphorIcon(btn.createSpan({ cls: 'sg-codex-table-sort-icon' }), on && sort.dir === -1 ? 'arrow-down' : 'arrow-up', on && sort.dir === -1 ? '↓' : '↑');
			btn.addEventListener('click', () => {
				this.tableSort = cycleSort(this.tableSort, id);
				this.tableRerender?.();
			});
			const handle = cell.createSpan({
				cls: 'sg-codex-table-resize',
				attr: {
					role: 'separator', tabindex: '0', 'aria-orientation': 'vertical',
					'aria-label': t('codex.table.resizeHint', { column: label }), title: t('codex.table.resizeHint', { column: label }),
				},
			});
			this.wireColumnResize(handle, kind, id, () => widths[index], (w) => { widths[index] = w; applyWidths(); });
		};
		headCell(0, t('codex.table.name'), false, ' sg-codex-table-col-name');
		columns.forEach((c, i) => headCell(i + 1, this.tableColumnLabel(c), c.numeric));
		headRow.createDiv({ cls: 'sg-codex-table-cell sg-codex-table-fill', attr: { 'aria-hidden': 'true' } });

		const bodyEl = table.createDiv({ cls: 'sg-codex-table-body', attr: { role: 'rowgroup' } });
		const renderRow = (i: number) => this.renderTableRow(bodyEl, ordered[i].entity, ordered[i].cells, columns, spec, i + 2);
		if (ordered.length > VIRTUALIZE_MIN) {
			bodyEl.addClass('is-virtualized');
			const gen = this._renderGen;
			this.galleryScroller = new VirtualScroller({
				scrollEl: frame,
				contentEl: bodyEl,
				count: ordered.length,
				itemH: TABLE_ROW_H,
				columns: 1,
				overscan: Platform.isMobile ? VIRTUAL_OVERSCAN_MOBILE : VIRTUAL_OVERSCAN,
				isStale: () => gen !== this._renderGen || !bodyEl.isConnected,
				renderSlice: (start, end) => {
					for (let i = start; i <= end; i++) renderRow(i);
					this.wireCardRoving(bodyEl, '.sg-codex-table-row');
				},
			});
		} else {
			for (let i = 0; i < ordered.length; i++) renderRow(i);
			this.wireCardRoving(bodyEl, '.sg-codex-table-row');
		}
		if (keepLeft || keepTop) {
			frame.scrollLeft = keepLeft;
			frame.scrollTop = keepTop;
		}

		// What the table shows, in words: how many, and how it is sorted.
		const foot = host.createDiv({ cls: 'sg-codex-table-foot' });
		foot.createSpan({
			text: ordered.length === 1
				? t('codex.table.countOne', { count: ordered.length, singular: spec.singular.toLowerCase() })
				: t('codex.table.countOther', { count: ordered.length, plural: spec.plural.toLowerCase() }),
		});
		foot.createSpan({ cls: 'sg-codex-table-foot-dot', text: '·' });
		foot.createSpan({ text: this.tableSortWords(columns) });
		if (phone) {
			swipe = foot.createSpan({ cls: 'sg-codex-table-swipe' });
			setPhosphorIcon(swipe.createSpan(), 'arrows-left-right', '↔');
			swipe.createSpan({ text: t('codex.table.swipe') });
			applyWidths();
		}
	}

	/** Measures a line of text in Plotverk's sans or the book serif, for fitting column widths. */
	private textMeasurer(): (text: string, weight: number, size: number, face: 'sans' | 'serif') => number {
		const ctx = createEl('canvas').getContext('2d');
		const style = this.containerEl.win.getComputedStyle(this.containerEl.doc.body);
		const sans = style.getPropertyValue('--pv-font').trim() || 'sans-serif';
		const serif = style.getPropertyValue('--pv-serif').trim() || 'serif';
		return (text, weight, size, face) => {
			if (!text) return 0;
			if (!ctx) return text.length * size * 0.55;
			ctx.font = `${weight} ${size}px ${face === 'serif' ? serif : sans}`;
			return ctx.measureText(text).width;
		};
	}

	/** Remember a column width the writer dragged (null: fit it to its content again). */
	private saveTableWidth(kind: EntityKind, id: string, width: number | null): void {
		const settings = this.plugin.settings;
		const all = { ...(settings.codexTableWidths ?? {}) };
		const forKind = { ...(all[kind] ?? {}) };
		if (width === null) delete forKind[id];
		else forKind[id] = width;
		if (Object.keys(forKind).length > 0) all[kind] = forKind;
		else delete all[kind];
		settings.codexTableWidths = all;
		runSafely(this.plugin.saveSettingsQuiet());
		if (this.colsPop) this.fillColumnsPicker(this.colsPop);
	}

	/**
	 * The edge of a column head: drag it to make the column wider or narrower,
	 * double-click to fit it to its content again. Arrow keys work too. The
	 * handle owns the pointer from press to release, so a touch drag never
	 * scrolls the table instead.
	 */
	private wireColumnResize(handle: HTMLElement, kind: EntityKind, id: string, getWidth: () => number, applyWidth: (w: number) => void): void {
		// Screen readers hear the width; it follows every change.
		handle.setAttrs({ 'aria-valuemin': String(MIN_COLUMN_WIDTH), 'aria-valuemax': String(MAX_COLUMN_WIDTH), 'aria-valuenow': String(getWidth()) });
		const setWidth = (w: number) => {
			applyWidth(w);
			handle.setAttr('aria-valuenow', String(w));
		};
		const fitAgain = () => {
			this.saveTableWidth(kind, id, null);
			this.tableRerender?.();
		};
		handle.addEventListener('click', (e) => e.stopPropagation());
		handle.addEventListener('dblclick', (e) => {
			e.stopPropagation();
			fitAgain();
		});
		// Arrow keys change the width (saved once the keys rest); Enter fits it again.
		let saveTimer: number | null = null;
		handle.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				if (saveTimer !== null) this.containerEl.win.clearTimeout(saveTimer);
				fitAgain();
				return;
			}
			if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
			e.preventDefault();
			const w = clampColumnWidth(getWidth() + (e.key === 'ArrowRight' ? 16 : -16));
			setWidth(w);
			if (saveTimer !== null) this.containerEl.win.clearTimeout(saveTimer);
			saveTimer = this.containerEl.win.setTimeout(() => {
				saveTimer = null;
				this.saveTableWidth(kind, id, getWidth());
			}, 400);
		});
		handle.addEventListener('pointerdown', (e: PointerEvent) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			handle.setPointerCapture(e.pointerId);
			handle.addClass('is-active');
			const startX = e.clientX;
			const startWidth = getWidth();
			const onMove = (ev: PointerEvent) => setWidth(clampColumnWidth(startWidth + ev.clientX - startX));
			const finish = (keep: boolean) => {
				handle.removeEventListener('pointermove', onMove);
				handle.removeEventListener('pointerup', onUp);
				handle.removeEventListener('pointercancel', onCancel);
				if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
				handle.removeClass('is-active');
				if (!keep) setWidth(startWidth);
				else if (getWidth() !== startWidth) this.saveTableWidth(kind, id, getWidth());
			};
			const onUp = () => finish(true);
			const onCancel = () => finish(false);
			handle.addEventListener('pointermove', onMove);
			handle.addEventListener('pointerup', onUp);
			handle.addEventListener('pointercancel', onCancel);
		});
	}

	/** "sorted by Age, youngest first" / "in the usual order". */
	private tableSortWords(columns: TableColumn[]): string {
		const sort = this.tableSort;
		if (!sort.id) return t('codex.table.usualOrder');
		const asc = sort.dir === 1;
		if (sort.id === NAME_SORT) {
			return t('codex.table.sortedBy', { column: t('codex.table.name'), direction: t(asc ? 'codex.table.dirAZ' : 'codex.table.dirZA') });
		}
		const col = columns.find((c) => c.id === sort.id);
		if (!col) return t('codex.table.usualOrder');
		let direction: string;
		if (col.id === SCENES_COLUMN) direction = t(asc ? 'codex.table.dirFewest' : 'codex.table.dirMost');
		else if (col.id === 'b:Age') direction = t(asc ? 'codex.table.dirYoungest' : 'codex.table.dirOldest');
		else if (col.numeric) direction = t(asc ? 'codex.table.dirSmallest' : 'codex.table.dirLargest');
		else direction = t(asc ? 'codex.table.dirAZ' : 'codex.table.dirZA');
		return t('codex.table.sortedBy', { column: this.tableColumnLabel(col), direction });
	}

	private renderTableRow(
		bodyEl: HTMLElement,
		entity: EntityInfo,
		cells: string[],
		columns: TableColumn[],
		spec: ReturnType<typeof getKindSpec>,
		rowIndex: number
	): void {
		const row = bodyEl.createDiv({
			cls: 'sg-codex-table-row',
			attr: { role: 'row', 'aria-rowindex': String(rowIndex) },
		});
		row.addEventListener('keydown', (e) => this.handleCardGroupKeydown(e, bodyEl, '.sg-codex-table-row', row, false));

		// Name: round photo + the name in the book serif, pinned on the left.
		const nameCell = row.createDiv({ cls: 'sg-codex-table-cell sg-codex-table-col-name', attr: { role: 'rowheader' } });
		const avatar = nameCell.createDiv({ cls: 'sg-codex-table-avatar' });
		if (entity.imagePath) {
			const imgFile = this.app.vault.getAbstractFileByPath(entity.imagePath);
			if (imgFile instanceof TFile) {
				avatar.createEl('img', { attr: { src: this.app.vault.getResourcePath(imgFile), alt: '', loading: 'lazy' } });
			}
		}
		if (!avatar.querySelector('img')) {
			avatar.addClass('is-icon');
			const look = entity.kind === 'character' ? { icon: 'user', fallbackIcon: '👤' } : this.sheetIcon(entity.file, spec);
			setPhosphorIcon(avatar.createDiv({ cls: 'sg-codex-table-avatar-icon' }), look.icon, look.fallbackIcon);
		}
		nameCell.createSpan({ cls: 'sg-codex-table-name', text: entity.name, attr: { title: entity.name } });
		if (!Platform.isPhone) {
			const editBtn = nameCell.createEl('button', {
				cls: 'sg-codex-table-edit',
				attr: { type: 'button', title: t('codex.card.editSheet'), 'aria-label': t('codex.card.editSheet') },
			});
			setPhosphorIcon(editBtn, 'note-pencil', '✎');
			editBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				runSafely(this.editEntity(entity));
			});
		}

		columns.forEach((col, i) => {
			const text = cells[i];
			const cell = row.createDiv({ cls: `sg-codex-table-cell${col.numeric ? ' is-num' : ''}`, attr: { role: 'cell' } });
			if (col.id === SCENES_COLUMN && text === '0') cell.addClass('is-zero');
			if (text) {
				cell.setText(text);
				cell.setAttr('title', text);
			}
		});
		row.createDiv({ cls: 'sg-codex-table-cell sg-codex-table-fill', attr: { 'aria-hidden': 'true' } });

		this.wireEntryOpen(row, entity);
		row.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			this.showEntityMenu(e, entity);
		});
	}

	// ─── Table view: the Columns window ────────────────────────────────────────

	private openColumnsPicker(): void {
		if (this.colsPop || this.viewMode !== 'table') return;
		const doc = this.containerEl.doc;
		const pop = doc.body.createDiv({
			cls: 'sg-codex-cols-pop' + (Platform.isPhone ? ' sg-codex-cols-pop--phone' : ''),
			attr: { role: 'dialog', 'aria-label': t('codex.table.columnsFor', { plural: getKindSpec(this.activeKind).plural }) },
		});
		this.colsPop = pop;
		this.colsPopKind = this.activeKind;
		this.colsBtn?.setAttr('aria-expanded', 'true');
		this.fillColumnsPicker(pop);
		this.positionColumnsPicker();

		// Escape closes; a click outside the window (not on its button) closes.
		// Escape is heard on the whole page: focus may have dropped out of the
		// window (a refill, a click on its title) and Escape must still close it.
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			const active = doc.activeElement;
			if (active && active !== doc.body && !pop.contains(active) && !this.containerEl.contains(active)) return;
			e.preventDefault();
			e.stopPropagation();
			this.closeColumnsPicker(true);
		};
		const onDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (!target || pop.contains(target) || this.colsBtn?.contains(target)) return;
			this.closeColumnsPicker(false);
		};
		const onResize = () => this.positionColumnsPicker();
		doc.addEventListener('keydown', onKey, true);
		doc.addEventListener('pointerdown', onDown, true);
		doc.defaultView?.addEventListener('resize', onResize);
		this.colsPopCleanup = () => {
			doc.removeEventListener('keydown', onKey, true);
			doc.removeEventListener('pointerdown', onDown, true);
			doc.defaultView?.removeEventListener('resize', onResize);
		};
		pop.querySelector<HTMLElement>('.sg-codex-cols-item')?.focus();
	}

	private closeColumnsPicker(returnFocus: boolean): void {
		this.colsPopCleanup?.();
		this.colsPopCleanup = null;
		this.colsPop?.remove();
		this.colsPop = null;
		this.colsPopKind = null;
		this.colsBtn?.setAttr('aria-expanded', 'false');
		if (returnFocus) this.colsBtn?.focus();
	}

	/** Under the Columns button, right edges lined up (phones: a sheet at the bottom, placed by CSS). */
	private positionColumnsPicker(): void {
		const pop = this.colsPop;
		if (!pop || Platform.isPhone) return;
		const btn = this.colsBtn;
		const win = this.containerEl.win;
		if (!btn || !btn.isConnected) return;
		const r = btn.getBoundingClientRect();
		const width = pop.offsetWidth || 280;
		const left = Math.max(8, Math.min(r.right - width, win.innerWidth - width - 8));
		const top = r.bottom + 6;
		pop.setCssProps({
			'--sg-cols-left': `${left}px`,
			'--sg-cols-top': `${top}px`,
			'--sg-cols-max-h': `${Math.max(200, win.innerHeight - top - 12)}px`,
		});
	}

	private fillColumnsPicker(pop: HTMLElement): void {
		const kind = this.activeKind;
		const spec = getKindSpec(kind);
		const focusedId = pop.querySelector<HTMLElement>('.sg-codex-cols-item:focus')?.dataset.col;
		pop.empty();
		pop.createDiv({ cls: 'sg-codex-cols-title', text: t('codex.table.columnsFor', { plural: spec.plural }) });

		const list = pop.createDiv({ cls: 'sg-codex-cols-list' });
		const fixed = list.createDiv({ cls: 'sg-codex-cols-item is-fixed', attr: { 'aria-disabled': 'true' } });
		setPhosphorIcon(fixed.createSpan({ cls: 'sg-codex-cols-dots' }), 'dots-six-vertical', '⋮');
		fixed.createSpan({ cls: 'sg-codex-cols-label', text: t('codex.table.nameAndPhoto') });
		fixed.createSpan({ cls: 'sg-codex-cols-note', text: t('codex.table.alwaysFirst') });
		fixed.createSpan({ cls: 'sg-codex-cols-check is-on' });

		// The columns in the table come first, in the table's order: dragging one
		// moves it here and in the table alike. The others wait below, under the
		// sheet's own headings; ticking one adds it at the end of the table.
		const shown = this.currentTableColumnIds();
		const byId = new Map(this.tableGroups.flatMap((g) => g.columns).map((c) => [c.id, c]));
		const addItem = (col: TableColumn, on: boolean) => {
			const item = list.createDiv({
				cls: 'sg-codex-cols-item' + (on ? ' is-on' : ''),
				attr: { role: 'checkbox', tabindex: '0', 'aria-checked': String(on), 'data-col': col.id },
			});
			const dots = item.createSpan({ cls: 'sg-codex-cols-dots' + (on ? '' : ' is-off'), attr: { 'aria-hidden': 'true' } });
			setPhosphorIcon(dots, 'dots-six-vertical', '⋮');
			item.createSpan({ cls: 'sg-codex-cols-label', text: this.tableColumnLabel(col) });
			if (col.id === SCENES_COLUMN) item.createSpan({ cls: 'sg-codex-cols-note', text: t('codex.table.fromPlotGrid') });
			item.createSpan({ cls: 'sg-codex-cols-check' + (on ? ' is-on' : '') });

			item.addEventListener('click', () => this.saveTableColumns(kind, toggleColumn(this.currentTableColumnIds(), col.id)));
			item.addEventListener('keydown', (e) => this.handleColumnsItemKey(e, list, item, kind, col.id));
			if (on) {
				dots.setAttr('title', t('codex.table.dragHint'));
				this.wireColumnDrag(dots, item, list, kind, col.id);
			} else {
				dots.addEventListener('click', (e) => e.stopPropagation());
			}
		};

		const shownCols = shown.map((id) => byId.get(id)).filter((c): c is TableColumn => !!c);
		if (shownCols.length > 0) {
			list.createDiv({ cls: 'sg-codex-cols-group', text: t('codex.table.groupShown') });
			for (const col of shownCols) addItem(col, true);
		}
		const groupTitle = (g: TableColumnGroup) => {
			if (g.type === 'section') return g.title;
			if (g.type === 'own') return t('codex.table.groupOwn');
			if (g.type === 'story') return t('codex.table.groupStory');
			return t('codex.table.groupMore');
		};
		for (const group of this.tableGroups) {
			const hidden = group.columns.filter((c) => !shown.includes(c.id));
			if (hidden.length === 0) continue;
			list.createDiv({ cls: 'sg-codex-cols-group', text: groupTitle(group) });
			for (const col of hidden) addItem(col, false);
		}

		const foot = pop.createDiv({ cls: 'sg-codex-cols-foot' });
		const reset = foot.createEl('button', { cls: 'sg-codex-cols-reset', attr: { type: 'button' }, text: t('codex.table.backToUsual') });
		reset.disabled = this.savedTableColumns(kind) === undefined && !this.plugin.settings.codexTableWidths?.[kind];
		reset.addEventListener('click', () => this.saveTableColumns(kind, null));

		if (focusedId) pop.querySelector<HTMLElement>(`.sg-codex-cols-item[data-col="${CSS.escape(focusedId)}"]`)?.focus();
	}

	/** Enter/Space shows or hides; arrows move between rows; Alt+arrows move a shown column earlier or later. */
	private handleColumnsItemKey(e: KeyboardEvent, list: HTMLElement, item: HTMLElement, kind: EntityKind, id: string): void {
		if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
			e.preventDefault();
			item.click();
			return;
		}
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		const delta = e.key === 'ArrowDown' ? 1 : -1;
		if (e.altKey) {
			const ids = this.currentTableColumnIds();
			if (ids.includes(id)) this.saveTableColumns(kind, moveColumnBy(ids, id, delta));
			return;
		}
		const items = Array.from(list.querySelectorAll<HTMLElement>('.sg-codex-cols-item[data-col]'));
		const i = items.indexOf(item);
		items[Math.max(0, Math.min(items.length - 1, i + delta))]?.focus();
	}

	/**
	 * Drag a shown column by its dots onto another shown one: it takes that
	 * column's place, in the window and in the table. The handle owns the
	 * pointer from press to release, so a touch drag never scrolls the window.
	 */
	private wireColumnDrag(handle: HTMLElement, item: HTMLElement, list: HTMLElement, kind: EntityKind, id: string): void {
		handle.addEventListener('click', (e) => e.stopPropagation());
		handle.addEventListener('pointerdown', (e: PointerEvent) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			handle.setPointerCapture(e.pointerId);
			item.addClass('is-dragging');
			let target: HTMLElement | null = null;
			// The line shows where it lands: above a column further up, below one further down.
			const setTarget = (next: HTMLElement | null) => {
				if (next === target) return;
				target?.removeClass('is-drop-target');
				target?.removeClass('is-drop-after');
				target = next;
				if (!target) return;
				const after = !!(item.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
				target.addClass(after ? 'is-drop-after' : 'is-drop-target');
			};
			const onMove = (ev: PointerEvent) => {
				const over = this.containerEl.doc.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.sg-codex-cols-item[data-col]') ?? null;
				const ok = over && over !== item && list.contains(over) && over.hasClass('is-on');
				setTarget(ok ? over : null);
			};
			const finish = (apply: boolean) => {
				handle.removeEventListener('pointermove', onMove);
				handle.removeEventListener('pointerup', onUp);
				handle.removeEventListener('pointercancel', onCancel);
				if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
				item.removeClass('is-dragging');
				const targetId = target?.dataset.col;
				setTarget(null);
				if (apply && targetId) this.saveTableColumns(kind, moveColumnTo(this.currentTableColumnIds(), id, targetId));
			};
			const onUp = () => finish(true);
			const onCancel = () => finish(false);
			handle.addEventListener('pointermove', onMove);
			handle.addEventListener('pointerup', onUp);
			handle.addEventListener('pointercancel', onCancel);
		});
	}

	/**
	 * Roving tabindex for a rendered group of card/row buttons: the first
	 * element matching `selector` inside `container` becomes the only tab
	 * stop, the rest are pulled out of tab order. Re-run this after every
	 * (re)build of the group — including each virtualized slice — since a
	 * torn-down-and-rebuilt group doesn't keep its old tabindex assignments.
	 */
	private wireCardRoving(container: HTMLElement, selector: string): void {
		const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
		items.forEach((item, i) => item.setAttribute('tabindex', i === 0 ? '0' : '-1'));
	}

	/**
	 * Arrow-key navigation between sibling cards/rows sharing `selector`
	 * inside `container`. `horizontal` also wires Left/Right (tile/list
	 * galleries); pass false for a single vertical list (the location tree).
	 */
	private handleCardGroupKeydown(
		e: KeyboardEvent,
		container: HTMLElement,
		selector: string,
		current: HTMLElement,
		horizontal = true
	): void {
		// Cards are role="button" divs, so Enter/Space activation is ours to
		// provide. Only when the card itself has focus — a key pressed on the
		// Edit button inside it must reach that button instead.
		if ((e.key === 'Enter' || e.key === ' ') && e.target === current && current.tagName !== 'BUTTON'
			&& !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
			e.preventDefault();
			current.click();
			return;
		}
		let delta = 0;
		if (e.key === 'ArrowDown' || (horizontal && e.key === 'ArrowRight')) delta = 1;
		else if (e.key === 'ArrowUp' || (horizontal && e.key === 'ArrowLeft')) delta = -1;
		else return;
		const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
		const i = items.indexOf(current);
		if (i === -1) return;
		const next = (i + delta + items.length) % items.length;
		e.preventDefault();
		items[i].setAttribute('tabindex', '-1');
		items[next].setAttribute('tabindex', '0');
		items[next].focus();
	}

	/**
	 * Collapsible hierarchy for locations: any location can nest inside
	 * another (dimension → planet → continent → country → city → street).
	 */
	private renderLocationTree(container: HTMLElement, project: StoryProject, entities: EntityInfo[]): void {
		const spec = getKindSpec('location');
		const treeEl = container.createDiv({ cls: 'sg-codex-tree' });

		const countDescendants = (node: EntityTreeNode<EntityInfo>): number =>
			node.children.reduce((sum, c) => sum + 1 + countDescendants(c), 0);

		const renderNode = (node: EntityTreeNode<EntityInfo>): void => {
			const entity = node.entity;
			const hasKids = node.children.length > 0;
			const collapsed = this.collapsedLocations.has(entity.file.path);

			const row = treeEl.createEl('button', { cls: 'sg-codex-tree-row', attr: { type: 'button' } });
			row.style.paddingLeft = `${10 + node.depth * 22}px`;
			row.addEventListener('keydown', (e) => this.handleCardGroupKeydown(e, treeEl, '.sg-codex-tree-row', row, false));

			const chev = row.createEl('button', { cls: 'sg-codex-tree-chevron' });
			if (hasKids) {
				setPhosphorIcon(chev, collapsed ? 'caret-right' : 'caret-down', collapsed ? '▸' : '▾');
				chev.title = collapsed ? t('codex.tree.expand') : t('codex.tree.collapse');
				chev.addEventListener('click', (e) => {
					e.stopPropagation();
					if (collapsed) this.collapsedLocations.delete(entity.file.path);
					else this.collapsedLocations.add(entity.file.path);
					void this.renderAll();
				});
			} else {
				chev.addClass('sg-codex-tree-chevron--leaf');
			}

			const icon = row.createSpan({ cls: 'sg-codex-tree-icon' });
			setPhosphorIcon(icon, spec.icon, spec.fallbackIcon);
			row.createSpan({ cls: 'sg-codex-tree-name', text: entity.name });
			if (hasKids) {
				const n = countDescendants(node);
				row.createSpan({ cls: 'sg-codex-tree-count', text: n === 1 ? t('codex.tree.placeCountOne', { count: n }) : t('codex.tree.placeCountOther', { count: n }) });
			}

			const addBtn = row.createEl('button', {
				cls: 'sg-codex-tree-add',
				title: t('codex.tree.newLocationInside', { name: entity.name }),
			});
			setPhosphorIcon(addBtn, 'plus', '+');
			addBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				this.createEntity(project, 'location', entity.name);
			});

			row.addEventListener('click', () => {
				runSafely(openOrReveal(this.app, entity.file, { state: { mode: 'preview' } }));
			});
			row.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				this.showEntityMenu(e, entity);
			});

			if (!collapsed) node.children.forEach(renderNode);
		};

		buildEntityTree(entities).forEach(renderNode);
		this.wireCardRoving(treeEl, '.sg-codex-tree-row');

		container.createDiv({
			cls: 'sg-codex-tree-hint',
			text: t('codex.tree.hint'),
		});
	}

	/** Re-parent a location: pick where it belongs (or make it top-level). */
	private pickParentFor(entity: EntityInfo): void {
		const project = this.currentProject();
		if (!project) return;
		const all = this.plugin.entityIndex.listShared(project.rootPath, 'location');
		// A location can't move under itself or anything inside it
		const blocked = descendantNames(all, entity.name);
		const candidates = all.filter((e) => !blocked.has(e.name.toLowerCase()));

		new ParentPickModal(this.app, candidates, (parent) => { runSafely((async () => {
			try {
				await this.app.fileManager.processFrontMatter(entity.file, (fm: Record<string, unknown>) => {
					// Stored as a wikilink so Obsidian keeps it valid on renames
					if (parent) fm['storygrid-parent'] = `[[${parent.name}]]`;
					else delete fm['storygrid-parent'];
				});
				new Notice(
					parent
						? t('codex.notice.movedUnderParent', { name: entity.name, parent: parent.name })
						: t('codex.notice.movedTopLevel', { name: entity.name })
				);
			} catch (err) {
				new Notice(t('codex.notice.moveFailed', { name: entity.name, msg: err instanceof Error ? err.message : '' }));
			}
		})()); }).open();
	}

	/** Faded, inert preview of what a filled character card looks like — reuses the real card markup so it's an honest preview, not a mockup. */
	private renderGhostCharacterCard(parent: HTMLElement): void {
		const card = parent.createDiv({ cls: 'sg-codex-card sg-codex-card--portrait sg-codex-card--ghost sg-ghost' });
		const ring = card.createDiv({ cls: 'sg-codex-card-portrait-ring' });
		const ph = ring.createDiv({ cls: 'sg-codex-card-portrait-placeholder' });
		setPhosphorIcon(ph, 'user', '◍');
		const body = card.createDiv({ cls: 'sg-codex-card-portrait-body' });
		body.createDiv({ cls: 'sg-codex-card-name', text: t('codex.ghost.name') });
		body.createDiv({ cls: 'sg-codex-card-portrait-subtitle', text: t('codex.ghost.subtitle') });
		const inner = body.createDiv({ cls: 'sg-codex-card-portrait-inner' });
		const wantsRow = inner.createDiv({ cls: 'sg-codex-card-portrait-inner-row' });
		wantsRow.createSpan({ cls: 'sg-codex-card-portrait-inner-label', text: t('codex.card.wantsLabel') });
		wantsRow.createSpan({ cls: 'sg-codex-card-portrait-inner-value', text: t('codex.ghost.wantsValue') });
		const needsRow = inner.createDiv({ cls: 'sg-codex-card-portrait-inner-row' });
		needsRow.createSpan({ cls: 'sg-codex-card-portrait-inner-label', text: t('codex.card.needsLabel') });
		needsRow.createSpan({ cls: 'sg-codex-card-portrait-inner-value', text: t('codex.ghost.needsValue') });
	}

	private renderEntityCard(grid: HTMLElement, entity: EntityInfo): void {
		const spec = getKindSpec(entity.kind);
		// A div acting as a button, not a <button>: Obsidian's button rules pin
		// buttons to one input-height line, which collapsed these tall cards
		// and stacked the gallery rows on top of each other. It also holds a
		// real <button> (Edit sheet), which a <button> must not contain.
		const card = grid.createDiv({
			cls: `sg-codex-card sg-codex-card--${entity.kind}`,
			attr: { role: 'button' },
		});
		card.addEventListener('keydown', (e) => this.handleCardGroupKeydown(e, grid, '.sg-codex-card', card));

		if (this.viewMode === 'list') {
			this.renderEntityRow(card, entity, spec);
			return;
		}

		// Portrait layout for people, living creatures and groups (entities/portrait-kinds.ts)
		if (isPortraitKind(entity.kind)) {
			card.addClass('sg-codex-card--portrait');

			// Visible card surface — sits below the overlapping photo. Name centered
			// (directly under the photo), all other text left-aligned.
			const bodyEl = card.createDiv({ cls: 'sg-codex-card-portrait-body' });
			bodyEl.createDiv({ cls: 'sg-codex-card-name', text: entity.name });

			if (entity.kind !== 'character') {
				// Creatures and groups: their own Type/Form/Rank as the subtitle, other
				// gallery facts as labelled rows — no character-only labels.
				const { subtitle, rows } = portraitCardText(entity.name, entity.facts);
				if (subtitle) bodyEl.createDiv({ cls: 'sg-codex-card-portrait-subtitle', text: subtitle });
				if (rows.length > 0) {
					const inner = bodyEl.createDiv({ cls: 'sg-codex-card-portrait-inner' });
					for (const fact of rows) {
						const row = inner.createDiv({ cls: 'sg-codex-card-portrait-inner-row' });
						row.createSpan({ cls: 'sg-codex-card-portrait-inner-label', text: fact.key });
						row.createSpan({ cls: 'sg-codex-card-portrait-inner-value', text: fact.value });
					}
				}
			}

			const fm: Record<string, unknown> = entity.kind === 'character'
				? this.app.metadataCache.getFileCache(entity.file)?.frontmatter ?? {}
				: {};
			// Under whatever name the writer gave these fields (Role renamed Papel).
			const role = String(builtInFrontmatterValue(fm, 'Role') ?? '').trim();
			const age = String(builtInFrontmatterValue(fm, 'Age') ?? '').trim();
			const want = String(builtInFrontmatterValue(fm, 'Want') ?? '').trim();
			const need = String(builtInFrontmatterValue(fm, 'Need') ?? '').trim();

			if (role || age) {
				const subtitle = bodyEl.createDiv({ cls: 'sg-codex-card-portrait-subtitle' });
				if (role) subtitle.createSpan({ text: role });
				if (role && age) subtitle.createSpan({ cls: 'sg-codex-card-portrait-dot', text: ' · ' });
				if (age) subtitle.createSpan({ text: age });
			}

			if (want || need) {
				const inner = bodyEl.createDiv({ cls: 'sg-codex-card-portrait-inner' });
				if (want) {
					const row = inner.createDiv({ cls: 'sg-codex-card-portrait-inner-row' });
					row.createSpan({ cls: 'sg-codex-card-portrait-inner-label', text: t('codex.card.wantsLabel') });
					row.createSpan({ cls: 'sg-codex-card-portrait-inner-value', text: want });
				}
				if (need) {
					const row = inner.createDiv({ cls: 'sg-codex-card-portrait-inner-row' });
					row.createSpan({ cls: 'sg-codex-card-portrait-inner-label', text: t('codex.card.needsLabel') });
					row.createSpan({ cls: 'sg-codex-card-portrait-inner-value', text: need });
				}
			}

			// Arc strip (characters only)
			if (entity.kind === 'character') {
				const appearances = this.appearanceIndex.get(entity.file.path) ?? [];
				if (appearances.length > 0) {
					const strip = bodyEl.createDiv({ cls: 'sg-codex-arc-strip' });
					const badge = strip.createSpan({ cls: 'sg-codex-arc-badge' });
					const bi = badge.createSpan();
					setPhosphorIcon(bi, 'film-script', '◆');
					badge.createSpan({
						text: appearances.length === 1 ? t('codex.card.sceneCountOne', { count: appearances.length }) : t('codex.card.sceneCountOther', { count: appearances.length }),
					});
					badge.title = appearances
						.map((a) => `${a.columnLabel ? a.columnLabel + ' — ' : ''}${a.cardTitle}`)
						.join('\n');
					badge.addEventListener('click', (e) => {
						e.stopPropagation();
						const file = this.app.vault.getAbstractFileByPath(appearances[0].gridPath);
						if (file instanceof TFile) runSafely(this.plugin.openGridFile(file, wantsNewTab(e)));
					});
				}
			}

			// Round photo ring — placed after body so it renders on top (DOM order)
			const ring = card.createDiv({ cls: 'sg-codex-card-portrait-ring' });
			if (entity.imagePath) {
				const imgFile = this.app.vault.getAbstractFileByPath(entity.imagePath);
				if (imgFile instanceof TFile) {
					ring.createEl('img', {
						attr: { src: this.app.vault.getResourcePath(imgFile), alt: entity.name },
					});
				}
			}
			if (!ring.querySelector('img')) {
				const ph = ring.createDiv({ cls: 'sg-codex-card-portrait-placeholder' });
				if (entity.kind === 'character') {
					setPhosphorIcon(ph, 'user', '👤');
				} else {
					const look = this.sheetIcon(entity.file, spec);
					setPhosphorIcon(ph, look.icon, look.fallbackIcon);
				}
			}

			const editBtn = card.createEl('button', { cls: 'sg-codex-card-edit', title: t('codex.card.editSheet'), attr: { 'aria-label': t('codex.card.editSheet') } });
			setPhosphorIcon(editBtn, 'note-pencil', '✎');
			editBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				runSafely(this.editEntity(entity));
			});
			this.wireEntryOpen(card, entity);
			card.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				this.showEntityMenu(e, entity);
			});
			return;
		}

		// Standard tile layout — square image header, facts list
		const media = card.createDiv({ cls: 'sg-codex-card-media' });
		if (entity.imagePath) {
			const imgFile = this.app.vault.getAbstractFileByPath(entity.imagePath);
			if (imgFile instanceof TFile) {
				media.createEl('img', {
					attr: { src: this.app.vault.getResourcePath(imgFile), alt: entity.name },
				});
			}
		}
		if (!media.querySelector('img')) {
			const ph = media.createDiv({ cls: 'sg-codex-card-media-icon' });
			const look = this.sheetIcon(entity.file, spec);
			setPhosphorIcon(ph, look.icon, look.fallbackIcon);
			if (look.label) ph.setAttr('aria-label', look.label);
		}

		const bodyEl = card.createDiv({ cls: 'sg-codex-card-body' });
		bodyEl.createDiv({ cls: 'sg-codex-card-name', text: entity.name });

		const factsEl = bodyEl.createDiv({ cls: 'sg-codex-card-facts' });
		for (const fact of entity.facts) {
			const row = factsEl.createDiv({ cls: 'sg-codex-card-fact' });
			row.createSpan({ cls: 'sg-codex-card-fact-key', text: fact.key });
			row.createSpan({ cls: 'sg-codex-card-fact-value', text: fact.value });
		}

		const editBtn = card.createEl('button', { cls: 'sg-codex-card-edit', title: t('codex.card.editSheet'), attr: { 'aria-label': t('codex.card.editSheet') } });
		setPhosphorIcon(editBtn, 'note-pencil', '✎');
		editBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			runSafely(this.editEntity(entity));
		});
		this.wireEntryOpen(card, entity);
		card.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			this.showEntityMenu(e, entity);
		});
	}

	/** Compact inbox-style row used in list view (reuses outer `.sg-codex-card`). */
	private renderEntityRow(
		card: HTMLElement,
		entity: EntityInfo,
		spec: ReturnType<typeof getKindSpec>
	): void {
		card.addClass('sg-codex-row');

		// Round avatar — cover image if present, otherwise a tinted kind icon
		const avatar = card.createDiv({ cls: 'sg-codex-row-avatar' });
		if (entity.imagePath) {
			const imgFile = this.app.vault.getAbstractFileByPath(entity.imagePath);
			if (imgFile instanceof TFile) {
				avatar.createEl('img', {
					attr: { src: this.app.vault.getResourcePath(imgFile), alt: entity.name },
				});
			}
		}
		if (!avatar.querySelector('img')) {
			avatar.addClass('sg-codex-row-avatar--icon');
			const ic = avatar.createDiv({ cls: 'sg-codex-row-avatar-icon' });
			const look = this.sheetIcon(entity.file, spec);
			setPhosphorIcon(ic, look.icon, look.fallbackIcon);
			if (look.label) ic.setAttr('aria-label', look.label);
		}

		// Main — bold name + muted one-line fact summary
		const main = card.createDiv({ cls: 'sg-codex-row-main' });
		main.createDiv({ cls: 'sg-codex-row-name', text: entity.name });
		const summary = entity.facts.map((f) => f.value).join(' · ');
		if (summary) {
			main.createDiv({ cls: 'sg-codex-row-summary', text: summary });
		}

		// Right meta — scene-count badge for characters
		if (entity.kind === 'character') {
			const appearances = this.appearanceIndex.get(entity.file.path) ?? [];
			if (appearances.length > 0) {
				const badge = card.createSpan({ cls: 'sg-codex-row-badge' });
				const bi = badge.createSpan();
				setPhosphorIcon(bi, 'film-script', '◆');
				badge.createSpan({
					text: appearances.length === 1 ? t('codex.card.sceneCountOne', { count: appearances.length }) : t('codex.card.sceneCountOther', { count: appearances.length }),
				});
				badge.title = appearances
					.map((a) => `${a.columnLabel ? a.columnLabel + ' — ' : ''}${a.cardTitle}`)
					.join('\n');
				badge.addEventListener('click', (e) => {
					e.stopPropagation();
					const file = this.app.vault.getAbstractFileByPath(appearances[0].gridPath);
					if (file instanceof TFile) runSafely(this.plugin.openGridFile(file, wantsNewTab(e)));
				});
			}
		}

		// Hover edit button — opens the guided sheet editor
		const editBtn = card.createEl('button', { cls: 'sg-codex-card-edit', title: t('codex.card.editSheet'), attr: { 'aria-label': t('codex.card.editSheet') } });
		setPhosphorIcon(editBtn, 'note-pencil', '✎');
		editBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			runSafely(this.editEntity(entity));
		});

		// Interactions — open the rendered detail page inside the Codex
		this.wireEntryOpen(card, entity);
		card.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			this.showEntityMenu(e, entity);
		});
	}

	private showEntityMenu(e: MouseEvent, entity: EntityInfo): void {
		const menu = new Menu();
		menu.addItem((item) => item
			.setTitle(t('codex.menu.open'))
			.setIcon('file-text')
			.onClick(() => this.showDetail(entity)));
		menu.addItem((item) => item
			.setTitle(t('codex.menu.openInNewTab'))
			.setIcon('file-plus')
			.onClick(() => this.openEntryInNewTab(entity)));
		menu.addItem((item) => item
			.setTitle(t('codex.menu.editSheet'))
			.setIcon('pencil')
			.onClick(() => this.editEntity(entity)));
		if (entity.kind === 'location') {
			menu.addItem((item) => item
				.setTitle(t('codex.menu.newLocationInside'))
				.setIcon('plus')
				.onClick(() => {
					const project = this.currentProject();
					if (project) this.createEntity(project, 'location', entity.name);
				}));
			menu.addItem((item) => item
				.setTitle(t('codex.menu.moveUnder'))
				.setIcon('corner-down-right')
				.onClick(() => this.pickParentFor(entity)));
		}
		menu.addItem((item) => item
			.setTitle(t('codex.menu.rename'))
			.setIcon('pencil')
			.onClick(() => {
				new TextPromptModal(this.app, t('codex.rename.title', { name: entity.name }), entity.name, (newName) => { runSafely((async () => {
					if (!newName || newName === entity.name) return;
					try {
						if (await renameEntitySheet(this.app, entity.file, newName) === 'taken') {
							new Notice(t('codex.notice.nameTaken', { name: newName }));
						}
					} catch (err) {
						new Notice(t('codex.notice.renameFailed', { msg: err instanceof Error ? err.message : '' }));
					}
				})()); }).open();
			}));
		menu.addSeparator();
		menu.addItem((item) => item
			.setTitle(t('common.delete'))
			.setIcon('trash')
			.onClick(() => {
				this.confirmDeleteSheet(entity);
			}));
		menu.showAtMouseEvent(e);
	}

	/**
	 * Move a sheet to the trash. When it has pictures in its own folder, the
	 * same question asks whether they go too ("Keep images" leaves them).
	 * Pictures kept anywhere else are never touched — other notes may use them.
	 */
	private confirmDeleteSheet(entity: EntityInfo, after?: () => void): void {
		void this.askDeleteSheet(entity, after);
	}

	private async askDeleteSheet(entity: EntityInfo, after?: () => void): Promise<void> {
		// Only pictures in the sheet's own folder that nothing else uses are offered.
		const images = (await sheetDeletePlan(this.app, entity.file)).trashable;
		const doTrash = async (withImages: boolean) => {
			try {
				await trashSheet(this.app, entity.file, withImages);
				new Notice(t('codex.notice.deleted', { name: entity.name }));
			} catch (err) {
				new Notice(t('codex.images.notice.actionFailed', { msg: err instanceof Error ? err.message : '' }));
			}
			after?.();
		};
		if (images.length === 0) {
			new ConfirmModal(this.app, t('codex.confirm.moveToTrash', { name: entity.name }), t('common.delete'), () => void doTrash(false)).open();
			return;
		}
		new ConfirmModal(
			this.app,
			t(images.length === 1 ? 'codex.confirm.trashWithImagesOne' : 'codex.confirm.trashWithImagesOther', { name: entity.name, count: images.length }),
			t('codex.confirm.imagesToo'),
			() => void doTrash(true),
			{ label: t('codex.confirm.keepImages'), onChoose: () => void doTrash(false) },
		).open();
	}

	// ─── Entity creation ───────────────────────────────────────────────────────

	private templatesForKind(kind: EntityKind): CharacterFieldTemplate[] {
		return writableTemplatesFor(this.plugin.settings, kind);
	}

	/**
	 * Re-open an existing entity document in the guided sheet editor.
	 * The document is parsed back into fields, edited in the modal, and the
	 * file is rewritten (and renamed, if the name changed) on save.
	 */
	private async editEntity(entity: EntityInfo): Promise<void> {
		// Reading the sheet, remembering it as it is on disk and writing it back
		// are shared with every other place that edits a sheet (entities/sheet-edit).
		// Another story kept inside the series folder is listed here, but its sheets belong to that story alone.
		const own = this.plugin.entityIndex.rootFor(entity.file.path);
		const scope = this.projectRoot !== null ? this.plugin.entityIndex.scopeFor(this.projectRoot) : null;
		const guest = own !== null && !!scope?.seriesId && !scopeHoldsRoot(scope, own);
		const edit = await prepareSheetEdit(this.plugin, entity.file, {
			fallbackKind: entity.kind,
			displayName: entity.name,
			projectRoot: guest ? own : this.projectRoot ?? undefined,
			onSaved: (file, oldPath) => {
				// Still showing this sheet after a rename: keep showing it at its new place.
				if (this.detailPath === oldPath) this.detailPath = file.path;
				void this.renderAll();
			},
		});
		if (!edit) return;
		openSheetEditor(this.app, edit.kind, edit.startName, edit.fields, edit.save, edit.options);
	}

	/** The Setups board: every setup of the book, by stage, with chapters. */
	private async renderSetupsBoard(host: HTMLElement, project: StoryProject): Promise<void> {
		const gen = this._renderGen;
		const lookups = await this.plugin.setupPlaces.lookups(project.rootPath, { series: true });
		if (gen !== this._renderGen || !host.isConnected) return;
		const q = this.searchQuery.trim().toLowerCase();
		const actions = this.plugin.setupActions;
		const setups = this.plugin.entityIndex.listShared(project.rootPath, SETUP_KIND)
			.filter((e) => !q || e.name.toLowerCase().includes(q))
			.map((e) => {
				const info = readSetup(this.app, e.file, e.name);
				return {
					file: e.file,
					name: e.name,
					description: setupDescription(this.app, e.file),
					state: info.state,
					later: info.later,
					summary: summarizeSetup(info.marks, info.state, lookups),
					movedFrom: actions.movedFrom(e.file.path, info.state),
					arriving: actions.takeArrival(e.file.path, info.state),
				};
			});
		renderSetupBoard(host, {
			setups,
			isPhone: Platform.isPhone,
			noMatchText: q
				? t('codex.gallery.emptySearch', { plural: getKindSpec(SETUP_KIND).plural.toLowerCase(), query: this.searchQuery.trim() })
				: undefined,
			openSheet: (sheet) => {
				this.detailPath = sheet.path;
				void this.renderAll();
			},
		});
	}

	/** Inline name-only quick-add row for dense `displayShape: 'row'` kinds. */
	private renderQuickAdd(container: HTMLElement, project: StoryProject): void {
		const kind = this.activeKind;
		const spec = getKindSpec(kind);
		const row = container.createDiv({ cls: 'sg-codex-quickadd' });
		// On the Setups board the add line is the only way to add, so on a phone its
		// button is the one filled button; elsewhere the + above stays the filled one.
		if (kind === SETUP_KIND) row.addClass('is-only-add');
		const input = row.createEl('input', {
			cls: 'sg-codex-quickadd-input',
			attr: { type: 'text', placeholder: t('codex.quickAdd.placeholder', { singular: spec.singular.toLowerCase() }) },
		});
		const btn = row.createEl('button', { cls: 'sg-codex-btn sg-codex-quickadd-btn' });
		const bi = btn.createSpan();
		setPhosphorIcon(bi, 'plus', '+');
		btn.createSpan({ text: t('codex.quickAdd.button') });

		const submit = async () => {
			const name = input.value.trim();
			if (!name) { input.focus(); return; }
			input.disabled = true;
			btn.disabled = true;
			try {
				await createEntityFile(this.app, this.rootForNew(project, kind), kind, name, []);
				void this.renderAll();
			} catch (err) {
				new Notice(t('codex.notice.createFailed', { kind, msg: err instanceof Error ? err.message : '' }));
				input.disabled = false;
				btn.disabled = false;
				input.focus();
			}
		};

		input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } });
		btn.addEventListener('click', () => void submit());
	}

	/** Where a new entry starts from: events and research belong to a book, so in a series' Codex that is the book being worked on. */
	private rootForNew(project: StoryProject, kind: EntityKind): string {
		const scope = this.plugin.entityIndex.scopeFor(project.rootPath);
		if (!staysWithBook(kind) || scope.seriesId === null) return project.rootPath;
		const book = this.plugin.settings.bookRegistry?.[this.plugin.settings.activeBookId ?? ''];
		if (book?.seriesId !== scope.seriesId || !book.gridPath) return project.rootPath;
		return projectRootFromGridPath(book.gridPath);
	}

	private createEntity(project: StoryProject, kind: EntityKind, parentName?: string): void {
		const root = this.rootForNew(project, kind);
		// The editor is a tab: if the project folder is renamed meanwhile, the sheet goes where it is now.
		const moveMark = pathMoveMark();
		openSheetEditor(
			this.app,
			kind,
			'',
			[],
			async (name, fields, aliases, start) => {
				let file: TFile;
				try {
					file = await createEntityFile(this.app, followRootMoves(root, moveMark), kind, name, fields, aliases, start?.cleanSlate);
				} catch (err) {
					// Nothing back: the sheet editor stays open with the writer's work.
					new Notice(t('codex.notice.createFailed', { kind, msg: err instanceof Error ? err.message : '' }));
					return;
				}
				// The sheet exists. From here a hiccup is reported, never a reason to save again (a second copy).
				try {
					if (parentName) {
						// Stored as a wikilink so Obsidian keeps it valid on renames
						await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
							fm['storygrid-parent'] = `[[${parentName}]]`;
						});
					}
					new Notice(
						parentName
							? t('codex.notice.entityCreatedWithParent', { singular: getKindSpec(kind).singular, basename: file.basename, parent: parentName })
							: t('codex.notice.entityCreated', { singular: getKindSpec(kind).singular, basename: file.basename })
					);
					this.plugin.celebrateMilestone('first-sheet', t('codex.milestone.firstEntry'));
					// Show the new entity in the codex detail view instead of a plain markdown tab
					this.detailPath = file.path;
					void this.renderAll();
				} catch (err) {
					reportError(err);
				}
				return file;
			},
			{
				savedTemplates: this.templatesForKind(kind),
				onSaveTemplate: (tpl) => {
					this.templatesForKind(kind).push(tpl);
					runSafely(this.plugin.saveSettings().then(() => { new Notice(t('codex.notice.templateSaved', { name: tpl.name })); }));
				},
				projectRoot: root,
				relationChoices: relationChoices(this.plugin.settings.customRelationshipTypes),
				plugin: this.plugin,
			}
		);
	}
}

/** Fuzzy picker for a location's new parent — null means top level. */
class ParentPickModal extends FuzzySuggestModal<EntityInfo | null> {
	constructor(
		app: App,
		private candidates: EntityInfo[],
		private onPick: (parent: EntityInfo | null) => void
	) {
		super(app);
		this.setPlaceholder(t('codex.parentPick.placeholder'));
	}

	getItems(): Array<EntityInfo | null> {
		return [null, ...this.candidates];
	}

	getItemText(item: EntityInfo | null): string {
		return item ? item.name : t('codex.parentPick.topLevel');
	}

	onChooseItem(item: EntityInfo | null): void {
		this.onPick(item);
	}
}
