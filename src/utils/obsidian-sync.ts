import type { App } from 'obsidian';

/**
 * Obsidian Sync leaves out file types it doesn't know until "Sync all other types" is on, and
 * that switch starts off on every device. Plot Grids and Timelines are such files. None of this
 * is public API, so every step is optional and a changed Obsidian only means "can't tell".
 */

const OTHER_TYPES = 'unsupported';
const DISMISSED_KEY = 'plotverk-sync-notice-dismissed';

interface SyncInstance {
	getRemoteVaultId?: () => string | null;
	filter?: { allowTypes?: Set<string> };
	setSyncType?: (type: string, on: boolean) => void;
}

interface AppInternals {
	internalPlugins?: { getEnabledPluginById?: (id: string) => SyncInstance | null };
	loadLocalStorage?: (key: string) => unknown;
	saveLocalStorage?: (key: string, value: unknown) => void;
}

/** Obsidian Sync, when this device is connected to a synced vault. */
function connectedSync(app: App): SyncInstance | null {
	const sync = (app as unknown as AppInternals).internalPlugins?.getEnabledPluginById?.('sync');
	return sync?.getRemoteVaultId?.() ? sync : null;
}

/** Whether Obsidian Sync carries Plotverk's files on this device. Null: not in use here, or can't tell. */
export function syncCarriesPlotverkFiles(app: App): boolean | null {
	const sync = connectedSync(app);
	const types = sync?.filter?.allowTypes;
	if (!sync?.setSyncType || !(types instanceof Set)) return null;
	return types.has(OTHER_TYPES);
}

/** Flips Obsidian's "Sync all other types" on this device. Only ever on the writer's own click. True when it took. */
export function setSyncPlotverkFiles(app: App, on: boolean): boolean {
	connectedSync(app)?.setSyncType?.(OTHER_TYPES, on);
	return syncCarriesPlotverkFiles(app) === on;
}

/** "Not now" is remembered on this device only: the other one still has to ask. */
export function syncNoticeDismissed(app: App): boolean {
	return (app as unknown as AppInternals).loadLocalStorage?.(DISMISSED_KEY) === true;
}

export function dismissSyncNotice(app: App): void {
	(app as unknown as AppInternals).saveLocalStorage?.(DISMISSED_KEY, true);
}
