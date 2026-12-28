import { FuzzySuggestModal, Notice, Editor, Menu, TFile } from 'obsidian';
import { runSafely } from '../utils/report-error';
import { sheetPlaceLabels, warnSharedName, type EntityInfo } from '../entities/entity-manager';
import { linkToEntry, linksByNameOnly } from '../refs/entity-link';
import { addEntityAlias } from '../entities/entity-write';
import { getKindSpec } from '../entities/entity-kinds';
import type StorygridPlugin from '../main';
import { t } from '../i18n';

/**
 * What both windows offer for a note: the entries of its own book or series,
 * as the @ list does (a note outside every story: the whole vault). Two
 * entries with one name also say where each lives.
 */
class OwnEntries {
	private readonly entries: EntityInfo[];
	private readonly places: Map<string, string>;

	constructor(plugin: StorygridPlugin, notePath: string) {
		this.entries = plugin.entityIndex.entriesFor(notePath);
		const root = plugin.entityIndex.rootFor(notePath);
		this.places = root === null ? new Map<string, string>() : sheetPlaceLabels(plugin.app, root, this.entries);
	}

	list(): EntityInfo[] {
		return this.entries;
	}

	text(entity: EntityInfo): string {
		const what = [getKindSpec(entity.kind).singular, this.places.get(entity.file.path)].filter(Boolean).join(', ');
		return `${entity.name} (${what})`;
	}
}

class EntityPickerModal extends FuzzySuggestModal<EntityInfo> {
	private readonly own: OwnEntries;

	constructor(
		private readonly plugin: StorygridPlugin,
		private readonly selectedText: string,
		private readonly editor: Editor,
		private readonly notePath: string,
	) {
		super(plugin.app);
		this.own = new OwnEntries(plugin, notePath);
		this.setPlaceholder('Pick a Codex entry to link to…');
	}

	getItems(): EntityInfo[] {
		return this.own.list();
	}

	getItemText(entity: EntityInfo): string {
		return this.own.text(entity);
	}

	onChooseItem(entity: EntityInfo): void {
		this.editor.replaceSelection(linkToEntry(this.app, entity.file.path, this.selectedText, this.notePath));
		if (linksByNameOnly(this.app, this.notePath)) warnSharedName(this.app, this.plugin.entityIndex.rootFor(this.notePath), entity.file);
	}
}

class AddAliasModal extends FuzzySuggestModal<EntityInfo> {
	private readonly own: OwnEntries;

	constructor(
		plugin: StorygridPlugin,
		private readonly alias: string,
		notePath: string,
	) {
		super(plugin.app);
		this.own = new OwnEntries(plugin, notePath);
		this.setPlaceholder(`Add "${alias}" as alias to which entry?`);
	}

	getItems(): EntityInfo[] {
		return this.own.list();
	}

	getItemText(entity: EntityInfo): string {
		return this.own.text(entity);
	}

	onChooseItem(entity: EntityInfo): void {
		runSafely(this.addAlias(entity));
	}

	private async addAlias(entity: EntityInfo): Promise<void> {
		try {
			const result = await addEntityAlias(this.app, entity.file, this.alias);
			if (result === 'duplicate') {
				new Notice(`"${this.alias}" is already an alias for ${entity.name}.`);
				return;
			}
			new Notice(`Added "${this.alias}" as alias for ${entity.name}.`);
		} catch (err) {
			// FuzzySuggestModal calls this without awaiting it, so a rejection
			// here used to vanish into an unhandled-promise warning — the writer
			// saw the modal close and assumed the alias was saved.
			new Notice(`Plotverk: Could not add alias. ${err instanceof Error ? err.message : ''}`);
		}
	}
}

export function registerLinkSelectionCommand(plugin: StorygridPlugin): void {
	const pathOf = (file: TFile | null | undefined): string => (file ?? plugin.app.workspace.getActiveFile())?.path ?? '';

	plugin.addCommand({
		id: 'link-selection',
		name: t('command.linkSelection'),
		editorCallback(editor: Editor, info) {
			const selected = editor.getSelection();
			if (!selected.trim()) {
				new Notice('Select some text first, then run this command.');
				return;
			}
			new EntityPickerModal(plugin, selected, editor, pathOf(info.file)).open();
		},
	});

	plugin.registerEvent(
		plugin.app.workspace.on('editor-menu', (menu: Menu, editor: Editor, info) => {
			const selected = editor.getSelection();
			if (selected.trim()) {
				menu.addItem((item) => {
					item
						.setTitle('Link to Codex entry')
						.setIcon('link')
						.onClick(() => {
							new EntityPickerModal(plugin, selected, editor, pathOf(info.file)).open();
						});
				});
				menu.addItem((item) => {
					item
						.setTitle(`Add "${selected}" as Codex alias`)
						.setIcon('tag')
						.onClick(() => {
							new AddAliasModal(plugin, selected, pathOf(info.file)).open();
						});
				});
			}
		})
	);
}
