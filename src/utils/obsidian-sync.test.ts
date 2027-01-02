import type { App } from 'obsidian';
import { dismissSyncNotice, setSyncPlotverkFiles, syncCarriesPlotverkFiles, syncNoticeDismissed } from './obsidian-sync';

function appWith(vaultId: string | null, types: string[]): App {
	const allowTypes = new Set(types);
	const stored = new Map<string, unknown>();
	return {
		internalPlugins: {
			getEnabledPluginById: (id: string) => (id !== 'sync' ? null : {
				getRemoteVaultId: () => vaultId,
				filter: { allowTypes },
				setSyncType: (type: string, on: boolean) => { if (on) allowTypes.add(type); else allowTypes.delete(type); },
			}),
		},
		loadLocalStorage: (k: string) => stored.get(k) ?? null,
		saveLocalStorage: (k: string, v: unknown) => stored.set(k, v),
	} as unknown as App;
}

describe('Obsidian Sync and Plotverk files', () => {
	it('sees that a fresh Sync leaves them out, and turns them on', () => {
		const app = appWith('vault', ['image', 'audio', 'pdf', 'video']);
		expect(syncCarriesPlotverkFiles(app)).toBe(false);
		expect(setSyncPlotverkFiles(app, true)).toBe(true);
		expect(syncCarriesPlotverkFiles(app)).toBe(true);
	});
	it('says nothing when the vault is not synced', () => {
		const app = appWith(null, []);
		expect(syncCarriesPlotverkFiles(app)).toBeNull();
		expect(setSyncPlotverkFiles(app, true)).toBe(false);
	});
	it('survives an Obsidian without these parts', () => {
		const app = {} as App;
		expect(syncCarriesPlotverkFiles(app)).toBeNull();
		expect(setSyncPlotverkFiles(app, true)).toBe(false);
		expect(syncNoticeDismissed(app)).toBe(false);
		dismissSyncNotice(app);
	});
	it('remembers "Not now"', () => {
		const app = appWith('vault', []);
		dismissSyncNotice(app);
		expect(syncNoticeDismissed(app)).toBe(true);
	});
});
