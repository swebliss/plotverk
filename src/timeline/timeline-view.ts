import { ItemView, WorkspaceLeaf, TFile, TFolder, TAbstractFile, Notice, ViewStateResult } from 'obsidian';
import { isSafetyNetPath } from '../utils/safety-paths';
import type StorygridPlugin from '../main';
import { TimelineData, createEmptyTimeline, remapTimelinePath } from './timeline-data';
import { GREGORIAN_CALENDAR } from './calendar';
import { TimelineController } from './timeline-render';
import { setPhosphorIcon } from '../utils/icons';
import { t } from '../i18n';
import { reportError, runSafely } from '../utils/report-error';
import { isFromNewerPlotverk, isWholeTimeline } from '../utils/write-guard';

export const VIEW_TYPE_TIMELINE = 'storygrid-timeline-view';

/**
 * File-backed ItemView for a project's `.timeline` JSON, registered exactly
 * like `.storygrid` (StorygridView) — same file-open blank-page fix, same
 * external-modify reload guard, same 800ms debounced save. The SVG rendering
 * itself lives in `TimelineController` (mirrors RelGraphController), mounted
 * into a content div this view owns.
 */
export class TimelineView extends ItemView {
	plugin: StorygridPlugin;

	private filePath: string | null = null;
	private timelineData: TimelineData | null = null;
	private controller: TimelineController | null = null;
	/** The view has closed: a late change (a sheet editor tab saved after) must not write its old copy back. */
	private closed = false;

	private saveTimer: number | null = null;
	private _selfWrite = false;
	/** The open file was saved by a newer Plotverk: shown, never saved over. */
	private _newerFile = false;
	/** "Not saved" was said once for this timeline. */
	private _saveRefusedWarned = false;

	constructor(leaf: WorkspaceLeaf, plugin: StorygridPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string { return VIEW_TYPE_TIMELINE; }
	getDisplayText(): string { return this.timelineData?.name ?? 'Timeline'; }
	getIcon(): string { return 'sg-git-commit'; }

	// ── Lifecycle ─────────────────────────────────────────────────────────────

	async onOpen(): Promise<void> {
		this.contentEl.addClass('sg-tl-view-root');
		// Labels are measured when drawn. If Plotverk's fonts are still loading
		// when the Timeline opens first, draw once more when they arrive so the
		// widths fit the real letters.
		if (activeDocument.fonts.status !== 'loaded') {
			void activeDocument.fonts.ready.then(() => {
				if (this.timelineData) this.renderAll();
			});
		}

		// PRIMARY blank-page fix, same pattern as StorygridView.
		this.registerEvent(
			this.app.workspace.on('file-open', (file: TFile | null) => {
				if (!file || file.extension !== 'timeline') return;
				if (this.leaf === this.app.workspace.getMostRecentLeaf()
					&& (this.filePath !== file.path || !this.timelineData)) {
					void this.loadTimeline(file.path);
				}
			})
		);

		// Reload when an external write changes our file, unless we're the writer.
		this.registerEvent(this.app.vault.on('modify', (file) => {
			if (!(file instanceof TFile)) return;
			if (file.path !== this.filePath) return;
			if (this._selfWrite) return;
			if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
			void this.loadTimeline(this.filePath);
		}));

		// Live-refresh events on Codex sheet changes touching this project (~400ms, matches codex-view.ts).
		let refreshTimer: number | null = null;
		const scheduleRefresh = (file?: TAbstractFile) => {
			if (file && isSafetyNetPath(file.path)) return;
			if (refreshTimer) window.clearTimeout(refreshTimer);
			refreshTimer = window.setTimeout(() => this.controller?.refresh(), 400);
		};
		this.registerEvent(this.app.metadataCache.on('changed', scheduleRefresh));
		this.registerEvent(this.app.vault.on('create', scheduleRefresh));
		this.registerEvent(this.app.vault.on('delete', scheduleRefresh));
		this.registerEvent(this.app.vault.on('rename', scheduleRefresh));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.followRenamedPath(oldPath, file.path)));

		// Our own file deleted while open: drop the stale drawing and offer a
		// fresh start instead of saving back into a file that no longer exists.
		this.registerEvent(this.app.vault.on('delete', (file) => {
			if (!(file instanceof TFile) || file.path !== this.filePath) return;
			if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
			this.timelineData = null;
			this.renderMissingState(file.path);
		}));
	}

	async onClose(): Promise<void> {
		this.closed = true;
		this.controller?.unmount();
		this.controller = null;
		try { await this.flushSave(); } catch (err) { reportError(err); }
		this.contentEl.removeClass('sg-tl-view-root');
		this.contentEl.empty();
	}

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		// Obsidian hands a view opened through registerExtensions its path under
		// `file`, not `filePath` — reading only our own key meant clicking any
		// .timeline in the explorer never loaded through this path at all, and
		// fell back on the file-open listener's timing-dependent
		// most-recent-leaf guard. Symptom: the tab kept showing whichever
		// timeline was open before. Same `?? state['file']` fallback as
		// StorygridView.setState.
		const fp = (state?.filePath ?? state?.file) as string | undefined;
		if (typeof fp === 'string' && fp) await this.loadTimeline(fp);
	}

	getState(): Record<string, unknown> {
		return { filePath: this.filePath };
	}

	getFilePath(): string | null {
		return this.filePath;
	}

	/**
	 * A file or folder was renamed or moved while this timeline is open. When it
	 * is this timeline's own file (or its project folder), keep saving to it at
	 * its new place — otherwise every later edit would be dropped. Scene dates,
	 * story loops and links that point at moved paths follow too, and are saved.
	 * Closed timelines are patched on disk by the plugin instead.
	 */
	followRenamedPath(oldPath: string, newPath: string): void {
		let fileMoved = false;
		if (this.filePath !== null) {
			const next = this.filePath === oldPath ? newPath
				: this.filePath.startsWith(`${oldPath}/`) ? newPath + this.filePath.slice(oldPath.length)
				: this.filePath;
			if (next !== this.filePath) {
				this.filePath = next;
				fileMoved = true;
			}
		}
		if (this.timelineData) {
			const before = JSON.stringify(this.timelineData);
			const next = remapTimelinePath(this.timelineData, oldPath, newPath);
			if (JSON.stringify(next) !== before) {
				this.timelineData = next;
				this.scheduleSave();
			}
		}
		// The project folder is read once per render: redraw so new events land in the moved project.
		if (fileMoved && this.timelineData) this.renderAll();
	}

	async onLoadFile(file: TFile): Promise<void> {
		await this.loadTimeline(file.path);
	}

	// ── Load & save ───────────────────────────────────────────────────────────

	async loadTimeline(filePath: string): Promise<void> {
		// This tab is switching to another timeline: save the open one first, under its own
		// name, and drop it. A save still waiting would otherwise write it into the other file.
		if (this.filePath && this.filePath !== filePath && this.timelineData) {
			try {
				await this.flushSave();
			} catch (err) {
				// Not saved: stay on this timeline, so its last edits are not lost.
				reportError(err);
				return;
			}
			// A refresh still waiting must not redraw without its timeline.
			this.controller?.unmount();
			this.controller = null;
			this.timelineData = null;
		}
		this.filePath = filePath;
		const file = this.app.vault.getAbstractFileByPath(filePath);
		if (!(file instanceof TFile)) {
			// A restored tab (or a stale link) pointing at a deleted timeline:
			// no error toast, no blank tab — one calm screen with one action.
			this.timelineData = null;
			this.renderMissingState(filePath);
			return;
		}
		try {
			const raw = await this.app.vault.read(file);
			// Another timeline was opened in this tab while this one was being read: that one wins.
			if (this.filePath !== filePath) return;
			this.timelineData = JSON.parse(raw) as TimelineData;
			this._newerFile = isFromNewerPlotverk((this.timelineData as { version?: unknown }).version);
			this._saveRefusedWarned = false;
			if (this._newerFile) new Notice(t('safety.newerFile', { name: file.basename }), 15000);
			this.renderAll();
		} catch {
			if (this.filePath !== filePath) return;
			new Notice('Plotverk: This timeline file is corrupted.');
			this.timelineData = null;
			this.renderCorruptedState(file.name);
		}
	}

	/**
	 * JSON.parse failed on this .timeline file — leave it on disk untouched
	 * (no auto-repair/overwrite) and show an in-view explanation instead of a
	 * blank tab, mirroring the ghost-content empty state's wrap/icon/title/
	 * body structure in timeline-render.ts's syncEmptyState().
	 */
	private renderCorruptedState(fileName: string): void {
		this.controller?.unmount();
		this.controller = null;
		this.contentEl.empty();
		const wrap = this.contentEl.createDiv({ cls: 'sg-tl-error' });
		setPhosphorIcon(wrap.createDiv({ cls: 'sg-tl-error-icon' }), 'warning', '⚠');
		wrap.createEl('h3', { text: t('timeline.error.title') });
		wrap.createEl('p', { cls: 'sg-tl-error-body', text: t('timeline.error.body', { file: fileName }) });
	}

	/**
	 * The .timeline file this tab points at no longer exists (deleted, moved,
	 * or never created). Same wrap/icon/title/body structure as the corrupted
	 * state, plus ONE button that starts a fresh, empty timeline at the same
	 * path and loads it. Nothing is written until that button is pressed.
	 */
	private renderMissingState(filePath: string): void {
		this.controller?.unmount();
		this.controller = null;
		this.contentEl.empty();
		const fileName = filePath.split('/').pop() ?? filePath;
		const wrap = this.contentEl.createDiv({ cls: 'sg-tl-error' });
		setPhosphorIcon(wrap.createDiv({ cls: 'sg-tl-error-icon' }), 'calendar-x', '📅');
		wrap.createEl('h3', { text: t('timeline.missing.title') });
		wrap.createEl('p', { cls: 'sg-tl-error-body', text: t('timeline.missing.body', { file: fileName }) });
		const btn = wrap.createEl('button', { cls: 'sg-tl-empty-cta', text: t('timeline.missing.cta') });
		btn.addEventListener('click', () => void this.startFreshTimeline(filePath));
	}

	private async startFreshTimeline(filePath: string): Promise<void> {
		// The whole project folder is gone (a stale tab from a deleted project):
		// never resurrect that folder — close this tab and open the current
		// project's timeline instead.
		const parent = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
		if (parent && !(this.app.vault.getAbstractFileByPath(parent) instanceof TFolder)) {
			new Notice(t('timeline.missing.folderGone', { folder: parent }));
			this.leaf.detach();
			await this.plugin.openOrCreateTimeline();
			return;
		}
		const name = (filePath.split('/').pop() ?? 'Timeline').replace(/\.timeline$/i, '') || 'Timeline';
		try {
			const data = createEmptyTimeline(name, GREGORIAN_CALENDAR, this.plugin.settings.timelineAppearance);
			await this.app.vault.create(filePath, JSON.stringify(data, null, 2));
		} catch (err) {
			new Notice(`Plotverk: Could not create the timeline. ${err instanceof Error ? err.message : ''}`);
			return;
		}
		new Notice(t('timeline.missing.created'));
		await this.loadTimeline(filePath);
	}

	private renderAll(): void {
		this.controller?.unmount();
		this.contentEl.empty();
		if (!this.timelineData || !this.filePath) return;
		const projectRoot = this.projectRoot();
		// The timeline this drawing belongs to: by path, and by file object (which
		// follows a rename; the path survives Sync replacing the file).
		const shownPath = this.filePath;
		const shownFile = this.app.vault.getAbstractFileByPath(shownPath);
		this.controller = new TimelineController(this.plugin, this.contentEl, {
			getData: () => this.timelineData!,
			mutate: (updater) => {
				if (!this.timelineData) return;
				// A change arriving late (a sheet editor tab saved after this view
				// closed or moved to another timeline) must not land on the wrong copy.
				if (this.closed || !this.filePath) return;
				if (this.filePath !== shownPath && this.app.vault.getAbstractFileByPath(this.filePath) !== shownFile) return;
				this.timelineData = updater(this.timelineData);
				this.scheduleSave();
			},
			getProjectRoot: () => projectRoot,
		});
		this.controller.mount();
	}

	private projectRoot(): string {
		if (!this.filePath) return '';
		const idx = this.filePath.lastIndexOf('/');
		return idx === -1 ? '' : this.filePath.slice(0, idx);
	}

	private scheduleSave(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => runSafely(this.flushSave()), 800);
	}

	private async flushSave(): Promise<void> {
		if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
		if (!this.timelineData || !this.filePath) return;
		const file = this.app.vault.getAbstractFileByPath(this.filePath);
		if (!(file instanceof TFile)) return;
		// Never save over a newer Plotverk's file, or save a timeline that came out broken.
		if (this._newerFile || !isWholeTimeline(this.timelineData)) {
			if (!this._saveRefusedWarned) {
				this._saveRefusedWarned = true;
				new Notice(t(this._newerFile ? 'safety.newerNotSaved' : 'safety.brokenNotSaved', { name: file.basename }), 15000);
			}
			return;
		}
		this._selfWrite = true;
		// A failed write reaches the writer (runSafely / onClose), and never leaves the
		// view deaf to changes made elsewhere.
		try {
			await this.app.vault.modify(file, JSON.stringify(this.timelineData, null, 2));
		} finally {
			this._selfWrite = false;
		}
	}
}
