import { Notice } from 'obsidian';
import type StorygridPlugin from '../main';
import { generateId } from '../grid-data';
import { t } from '../i18n';
import { nextPaletteName } from '../utils/palettes';

/**
 * The save / remove / "Save as palette" callbacks every colour picker shares,
 * so saved colours and palettes behave the same in the Plot Grid, the Timeline
 * and the relationship type window.
 */
export function colorPersistCallbacks(plugin: StorygridPlugin): {
	onSaveColor: (c: string) => void;
	onRemoveSaved: (c: string) => void;
	onCreatePalette: (colors: string[]) => { id: string; name: string; colors: string[] } | null;
} {
	return {
		onSaveColor: (c: string) => {
			const saved = [...(plugin.settings.savedColors ?? [])];
			if (!saved.includes(c)) {
				plugin.settings.savedColors = [c, ...saved].slice(0, 32);
				void plugin.saveSettings();
			}
		},
		onRemoveSaved: (c: string) => {
			plugin.settings.savedColors = (plugin.settings.savedColors ?? []).filter((x) => x !== c);
			void plugin.saveSettings();
		},
		onCreatePalette: (colors: string[]) => {
			if (!colors.length) return null;
			const palettes = plugin.settings.colorPalettes;
			const pal = {
				id: generateId(),
				name: nextPaletteName(palettes, (n) => t('grid.default.paletteName', { n })),
				colors: [...colors],
			};
			palettes.push(pal);
			void plugin.saveSettings();
			new Notice(t('grid.notice.paletteSaved', { name: pal.name }));
			return pal;
		},
	};
}
