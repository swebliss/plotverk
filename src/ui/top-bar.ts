/**
 * The white top bar shared by the five Plotverk screens (Overview, Plot Grid,
 * Codex, Social Maps, Timeline): the screen's name with a small arrow that
 * opens a menu of the five screens, then the book's name in a softer grey.
 * Each screen adds its own tools and its one main button after these.
 */
import { Menu, type TFile } from 'obsidian';
import type StorygridPlugin from '../main';
import type { ModuleId } from '../modules';
import { t } from '../i18n';
import {
	setPhosphorIcon, DASHBOARD_ICON, GRID_VIEW_ICON, CODEX_ICON, CONNECTIONS_MAP_ICON, TIMELINE_ICON,
} from '../utils/icons';
import { runSafely } from '../utils/report-error';
import { wantsNewTab } from '../utils/screen-leaf';

export type ScreenId = 'dashboard' | 'grid' | 'codex' | 'socialMaps' | 'timeline';

interface ScreenDef {
	id: ScreenId;
	/** Phosphor key for the bar. */
	icon: string;
	/** Registered icon name for the Obsidian menu (same drawing). */
	menuIcon: string;
	fallback: string;
	name: () => string;
	module?: ModuleId;
}

// Emma's order (2026-11-26): Overview, Plot Grid, Codex, Social Maps, Timeline.
const SCREENS: ScreenDef[] = [
	{ id: 'dashboard', icon: DASHBOARD_ICON, menuIcon: 'sg-chart-bar', fallback: '▦', name: () => t('dashboard.tabTitle') },
	{ id: 'grid', icon: GRID_VIEW_ICON, menuIcon: 'sg-squares-four', fallback: '▦', name: () => t('modules.plotGrid.name'), module: 'plotGrid' },
	{ id: 'codex', icon: CODEX_ICON, menuIcon: 'sg-globe', fallback: '◎', name: () => t('codex.title'), module: 'codex' },
	{ id: 'socialMaps', icon: CONNECTIONS_MAP_ICON, menuIcon: 'sg-graph', fallback: '⬡', name: () => t('modules.socialMaps.name'), module: 'socialMaps' },
	{ id: 'timeline', icon: TIMELINE_ICON, menuIcon: 'sg-git-commit', fallback: '•', name: () => t('modules.timeline.name'), module: 'timeline' },
];

export interface ScreenTitleOpts {
	/** The project this screen shows; the Codex opens on the same story. Read at click time, so a screen may update it. */
	projectRoot?: string;
	/** The grid that belongs to this project, when the screen already knows it. */
	gridFile?: TFile;
	/** The book's name, shown muted after the screen's name (an empty string still makes the place, to fill in later). */
	bookName?: string;
	/** Open Overview, Social Maps and Timeline on `projectRoot` instead of the active project (Plot Grid: its own story, as its old buttons did). */
	scopeToProject?: boolean;
}

/**
 * Opens a screen the same way the old shortcut icons did: the Codex and Plot Grid
 * open this screen's story; Overview, Social Maps and Timeline follow the active
 * project (the Overview is the one place that changes it).
 */
function openScreen(plugin: StorygridPlugin, id: ScreenId, opts: ScreenTitleOpts, newTab: boolean): void {
	const root = opts.scopeToProject ? opts.projectRoot : undefined;
	switch (id) {
		case 'dashboard': runSafely(plugin.openDashboard(root, newTab)); break;
		case 'grid': runSafely(opts.gridFile ? plugin.openGridFile(opts.gridFile, newTab) : plugin.openCurrentGrid(newTab)); break;
		case 'codex': runSafely(plugin.openCodex(opts.projectRoot, undefined, { newTab })); break;
		case 'socialMaps': runSafely(plugin.openSocialMaps(undefined, root, { newTab })); break;
		case 'timeline': runSafely(plugin.openOrCreateTimeline(root, newTab)); break;
	}
}

/**
 * Screen name + arrow (opens the screen menu) and the muted book name, added
 * to `bar`. Returns the screen button.
 */
export function renderScreenTitle(bar: HTMLElement, plugin: StorygridPlugin, current: ScreenId, opts: ScreenTitleOpts = {}): HTMLButtonElement {
	const def = SCREENS.find((s) => s.id === current) ?? SCREENS[0];
	const btn = bar.createEl('button', {
		cls: 'pv-bar-screen',
		attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: t('topBar.switchScreen') },
	});
	setPhosphorIcon(btn.createSpan({ cls: 'pv-bar-screen-icon' }), def.icon, def.fallback);
	btn.createSpan({ cls: 'pv-bar-screen-name', text: def.name() });
	setPhosphorIcon(btn.createSpan({ cls: 'pv-bar-screen-caret' }), 'caret-down', '▾');

	btn.addEventListener('click', () => {
		const menu = new Menu();
		for (const s of SCREENS) {
			if (s.module && !plugin.isModuleOn(s.module)) continue;
			const here = s.id === current;
			menu.addItem((item) => {
				item.setIcon(s.menuIcon);
				if (here) {
					item.setTitle(createFragment((f) => {
						f.appendText(s.name());
						f.createSpan({ cls: 'pv-bar-menu-here', text: t('topBar.youAreHere') });
					}));
					item.setChecked(true);
				} else {
					item.setTitle(s.name());
					item.onClick((evt) => openScreen(plugin, s.id, opts, wantsNewTab(evt)));
				}
			});
		}
		btn.setAttribute('aria-expanded', 'true');
		menu.onHide(() => btn.setAttribute('aria-expanded', 'false'));
		const r = btn.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom + 4 }, btn.ownerDocument);
	});

	if (opts.bookName !== undefined) bar.createSpan({ cls: 'pv-bar-book', text: opts.bookName, attr: { title: opts.bookName } });
	return btn;
}
