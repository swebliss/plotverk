import { App, Notice } from 'obsidian';
import { t } from '../i18n';
import { dismissSyncNotice, setSyncPlotverkFiles, syncCarriesPlotverkFiles, syncNoticeDismissed } from '../utils/obsidian-sync';

/** Obsidian Sync is on but leaves Plot Grids and Timelines out: say so, with the switch right there. */
export function offerToSyncPlotverkFiles(app: App): void {
	if (syncCarriesPlotverkFiles(app) !== false || syncNoticeDismissed(app)) return;
	const fragment = createFragment();
	fragment.createDiv({ cls: 'sg-gather-notice-line', text: t('sync.notice.problem') });
	fragment.createDiv({ cls: 'sg-gather-notice-line', text: t('sync.notice.detail') });
	const cls = 'sg-setup-notice-open sg-alias-follow-notice-btn';
	const on = fragment.createEl('button', { cls, text: t('sync.notice.turnOn') });
	const later = fragment.createEl('button', { cls, text: t('sync.notice.notNow') });
	const notice = new Notice(fragment, 0);
	on.addEventListener('click', () => {
		notice.hide();
		new Notice(t(setSyncPlotverkFiles(app, true) ? 'sync.notice.done' : 'sync.notice.failed'), 12000);
	});
	later.addEventListener('click', () => {
		notice.hide();
		dismissSyncNotice(app);
	});
}
