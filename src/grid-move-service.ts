import { Notice, TFile } from 'obsidian';
import type StorygridPlugin from './main';
import type { GridData } from './grid-data';
import { CellMove, replayCellMoves } from './grid-group-move';
import { addGridMove, cleanGridMoves, findGridMove, GridMoveRecord, newGridMoveId } from './utils/grid-moves';
import { writeProjectMirror } from './utils/project-data-store';
import { plotverkEvents } from './utils/plotverk-events';
import { isFromNewerPlotverk, isWholeGrid } from './utils/write-guard';
import { reportError } from './utils/report-error';
import { t } from './i18n';

/** A group move was recorded, undone or redone: the Activity history redraws. */
export const GRID_MOVES_EVENT = 'storygrid:grid-moves';

/** A grid view that has the grid loaded: it replays moves on its own copy, redraws and saves. */
export interface GridMoveTarget {
	/** null = the view shows a different grid now (another grid took over the path). */
	replayGroupMove(gridId: string, moves: CellMove[], direction: 'undo' | 'redo'): { done: number; left: number } | null;
}

/**
 * Several Plot Grid cards moved together: kept per project so the Activity
 * history shows the move with Undo / Redo, and the notice after a move has an
 * Undo button. Undo never removes a card and never moves one onto a taken spot.
 */
export class GridMoveService {
	private replaying = new Set<string>();

	constructor(
		private plugin: StorygridPlugin,
		/** The loaded grid view showing this grid file, if any. */
		private openView: (gridPath: string) => GridMoveTarget | null,
	) {}

	private dashboard() {
		const settings = this.plugin.settings;
		settings.dashboard ??= { goals: {}, todos: {}, typedWords: {}, streaks: {} };
		return settings.dashboard;
	}

	/** Mend damaged records once at start-up. */
	seed(): void {
		const map = this.plugin.settings.dashboard?.gridMoves;
		if (map) for (const key of Object.keys(map)) map[key] = cleanGridMoves(map[key]);
	}

	private async saveRecords(root: string): Promise<void> {
		await this.plugin.saveSettingsQuiet();
		// A grid outside every project has no project folder to keep a copy in.
		if (root) void writeProjectMirror(this.app, root, this.dashboard());
		plotverkEvents.dispatchEvent(new CustomEvent(GRID_MOVES_EVENT));
	}

	private get app() { return this.plugin.app; }

	/** A group move just happened in a grid view: keep it and say so, with an Undo button. */
	async record(gridPath: string, grid: GridData, count: number, moves: CellMove[]): Promise<void> {
		if (!moves.length) return;
		const record: GridMoveRecord = {
			id: newGridMoveId(),
			at: new Date().toISOString(),
			gridPath,
			gridId: grid.id,
			gridName: grid.name || (gridPath.split('/').pop() ?? '').replace(/\.storygrid$/i, ''),
			count,
			moves: moves.map((m) => ({ ...m })),
			state: 'applied',
		};
		const root = this.plugin.entityIndex.rootFor(gridPath) ?? '';
		addGridMove(this.dashboard().gridMoves ??= {}, root, record);
		this.notice(t('gridMove.notice.moved', { count }), record.id, 'undo');
		await this.saveRecords(root);
	}

	async replay(id: string, direction: 'undo' | 'redo'): Promise<void> {
		if (this.replaying.has(id)) return;
		this.replaying.add(id);
		try {
			await this.replayOnce(id, direction);
		} finally {
			this.replaying.delete(id);
		}
	}

	private async replayOnce(id: string, direction: 'undo' | 'redo'): Promise<void> {
		const hit = findGridMove(this.dashboard().gridMoves, id);
		if (!hit) return;
		const { record, root } = hit;
		if ((direction === 'undo') !== (record.state === 'applied')) return;
		const clean = cleanGridMoves([record])[0];
		if (!clean) {
			new Notice(t('gridMove.notice.cantChange'));
			return;
		}

		let result: { done: number; left: number } | null = null;
		// The grid is there but is a different one now, or from a newer Plotverk (never saved over).
		let blocked = false;
		const view = this.openView(record.gridPath);
		if (view) {
			result = view.replayGroupMove(record.gridId, clean.moves, direction);
			blocked = !result;
		} else {
			const file = this.app.vault.getAbstractFileByPath(record.gridPath);
			if (file instanceof TFile) {
				await this.app.vault.process(file, (current) => {
					// Opened in a view meanwhile: that view owns the grid now — leave the file alone.
					if (this.openView(record.gridPath)) return current;
					try {
						const grid = JSON.parse(current) as GridData;
						// Never save over a newer Plotverk's grid, a broken one, or a different grid at this path.
						if (isFromNewerPlotverk((grid as { version?: unknown }).version) || !isWholeGrid(grid) || grid.id !== record.gridId) {
							blocked = true;
							return current;
						}
						const out = replayCellMoves(grid, clean.moves, direction);
						result = { done: out.done, left: out.left };
						return out.done ? JSON.stringify(out.grid, null, 2) : current;
					} catch {
						blocked = true;
						return current; // Unreadable grid — leave it exactly as it is
					}
				});
				// Opened in a view while the file was being read: that view does it.
				const opened = !result && !blocked ? this.openView(record.gridPath) : null;
				if (opened) {
					result = opened.replayGroupMove(record.gridId, clean.moves, direction);
					blocked = !result;
				}
			}
		}

		if (!result) {
			new Notice(t(blocked ? 'gridMove.notice.cantChange' : 'gridMove.notice.gridGone'));
			return;
		}
		const { done, left } = result;
		if (!done) {
			new Notice(t('gridMove.notice.nothing'));
			return;
		}
		record.state = direction === 'undo' ? 'undone' : 'applied';
		const message = direction === 'undo'
			? t('gridMove.notice.undone')
			: t('gridMove.notice.redone', { count: record.count });
		const leftLine = left === 0 ? '' : ' ' + (left === 1 ? t('gridMove.notice.left.one') : t('gridMove.notice.left', { count: left }));
		this.notice(message + leftLine, record.id, direction === 'undo' ? 'redo' : 'undo');
		await this.saveRecords(root);
	}

	private notice(message: string, id: string, next: 'undo' | 'redo'): void {
		const fragment = createFragment();
		fragment.createSpan({ text: message });
		const btn = fragment.createEl('button', {
			cls: 'sg-setup-notice-open sg-alias-follow-notice-btn',
			text: next === 'undo' ? t('gridMove.undo') : t('gridMove.redo'),
		});
		const notice = new Notice(fragment, 10000);
		btn.addEventListener('click', () => {
			notice.hide();
			this.replay(id, next).catch(reportError);
		});
	}
}
