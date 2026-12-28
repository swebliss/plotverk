import { App, Modal } from 'obsidian';
import type { GatherPreview, GatherService } from '../gather-service';
import { folderOfPath } from '../entities/gather-plan';
import { t } from '../i18n';
import { reportError } from '../utils/report-error';

/**
 * "Gather sheets into the series Codex": first the whole list, what moves (from
 * where to where) and what stays and why; nothing moves before the main button
 * is pressed. Closing the window changes nothing.
 */
export class GatherModal extends Modal {
	private running = false;

	constructor(app: App, private readonly gather: GatherService, private readonly root: string) {
		super(app);
	}

	/** While sheets move, the window stays: it shows how far it is. */
	close(): void {
		if (!this.running) super.close();
	}

	onOpen(): void {
		this.contentEl.addClass('sg-prompt-modal', 'sg-gather');
		this.modalEl.addClass('sg-gather-modal');
		this.contentEl.createEl('h3', { text: t('gather.title') });
		this.contentEl.createEl('p', { cls: 'sg-gather-note', text: t('gather.reading') });
		this.gather.preview(this.root).then((p) => this.draw(p)).catch((err) => {
			this.close();
			reportError(err);
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private draw(preview: GatherPreview | null): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h3', { text: t('gather.title') });
		const { moves = [], stays = [], blocks = [] } = preview ?? {};

		if (!preview || (!moves.length && !stays.length)) {
			contentEl.createEl('p', { cls: 'sg-gather-note', text: preview ? t('gather.nothing') : t('gather.noSeries') });
			this.closeButton(contentEl.createDiv({ cls: 'sg-modal-actions' }));
			return;
		}
		// What, why and because in short; the whole explanation folded under it.
		this.gather.markExplained(this.root);
		if (moves.length) contentEl.createEl('p', { cls: 'sg-gather-note', text: t('gather.short') });
		contentEl.createEl('p', { cls: 'sg-gather-note', text: moves.length ? t('gather.intro', { folder: `${preview.scope.home}/Codex` }) : t('gather.noneMoves') });

		const why = contentEl.createEl('details', { cls: 'sg-gather-why' });
		why.createEl('summary', { text: t('gather.why.title') });
		for (const text of this.gather.explanation(this.root)) why.createEl('p', { text });

		const lists = contentEl.createDiv({ cls: 'sg-gather-lists', attr: { tabindex: '0', role: 'region', 'aria-label': t('gather.lists') } });
		if (moves.length) {
			const ul = this.section(lists, moves.length === 1 ? t('gather.moves.one') : t('gather.moves', { count: moves.length }));
			for (const m of moves) this.row(ul, m.name, `${folderOfPath(m.path)} → ${folderOfPath(m.to)}`);
		}
		if (stays.length) {
			const ul = this.section(lists, stays.length === 1 ? t('gather.stays.one') : t('gather.stays', { count: stays.length }));
			for (const s of stays) this.row(ul, s.name, t(`gather.stay.${s.reason}`, { other: s.other ?? '' }), folderOfPath(s.path));
		}

		if (moves.length) {
			for (const b of blocks) contentEl.createEl('p', { cls: 'sg-gather-block', text: t(`gather.block.${b}`) });
			if (!blocks.length) contentEl.createEl('p', { cls: 'sg-gather-note', text: t('gather.before') });
		}
		const actions = contentEl.createDiv({ cls: 'sg-modal-actions' });
		if (!moves.length) {
			this.closeButton(actions);
			return;
		}
		const progress = actions.createSpan({ cls: 'sg-gather-progress', attr: { 'aria-live': 'polite' } });
		const cancel = actions.createEl('button', { cls: 'sg-modal-btn', text: t('gather.cancel') });
		cancel.addEventListener('click', () => this.close());
		const go = actions.createEl('button', {
			cls: 'sg-modal-btn sg-modal-btn-primary mod-cta',
			text: moves.length === 1 ? t('gather.go.one') : t('gather.go', { count: moves.length }),
		});
		go.disabled = blocks.length > 0;
		go.addEventListener('click', () => {
			if (this.running) return;
			this.running = true;
			go.disabled = true;
			cancel.disabled = true;
			progress.setText(t('gather.copying'));
			this.gather.gather(this.root, moves, (n, total) => progress.setText(t('gather.progress', { n, total })))
				.then((result) => {
					this.running = false;
					this.close();
					// Null: something changed since the list was made (an Obsidian setting, another gather running).
					if (result) this.gather.announce(result);
					else new GatherModal(this.app, this.gather, this.root).open();
				})
				.catch((err) => {
					this.running = false;
					this.close();
					reportError(err);
				});
		});
		cancel.focus();
	}

	private closeButton(actions: HTMLElement): void {
		actions.createEl('button', { cls: 'sg-modal-btn', text: t('gather.close') }).addEventListener('click', () => this.close());
	}

	private section(parent: HTMLElement, title: string): HTMLElement {
		const sec = parent.createDiv({ cls: 'sg-gather-section' });
		sec.createEl('h4', { text: title });
		return sec.createEl('ul');
	}

	private row(ul: HTMLElement, name: string, detail: string, place?: string): void {
		const li = ul.createEl('li');
		const head = li.createDiv({ cls: 'sg-gather-name', text: name });
		if (place) head.createSpan({ cls: 'sg-gather-place', text: place });
		li.createDiv({ cls: 'sg-gather-detail', text: detail });
	}
}
