/**
 * Pure rules for colour palettes (Obsidian-free): which ones are built in,
 * naming a new one, renaming and deleting the writer's own.
 */

import { DEFAULT_SETTINGS } from '../default-settings';
import type { ColorPalette } from '../grid-data';

/** Palettes that ship with Plotverk; any other id is one the writer saved. */
export const BUILT_IN_PALETTE_IDS: ReadonlySet<string> = new Set(
	DEFAULT_SETTINGS.colorPalettes.map((p) => p.id),
);

export function isBuiltInPalette(id: string): boolean {
	return BUILT_IN_PALETTE_IDS.has(id);
}

/** Next free default name: counts only the writer's own palettes and skips names already taken. */
export function nextPaletteName(
	palettes: ReadonlyArray<Pick<ColorPalette, 'id' | 'name'>>,
	makeName: (n: number) => string,
): string {
	const taken = new Set(palettes.map((p) => p.name));
	let n = palettes.filter((p) => !isBuiltInPalette(p.id)).length + 1;
	while (taken.has(makeName(n))) n++;
	return makeName(n);
}

/** Renames one of the writer's own palettes. Built-in, unknown id or empty name: nothing changes. */
export function renamePalette(palettes: ColorPalette[], id: string, name: string): ColorPalette[] {
	const trimmed = name.trim();
	if (!trimmed || isBuiltInPalette(id) || !palettes.some((p) => p.id === id)) return palettes.map((p) => ({ ...p }));
	return palettes.map((p) => (p.id === id ? { ...p, name: trimmed } : { ...p }));
}

/** Deletes one of the writer's own palettes; if it was the active one, falls back to the default or the first left. */
export function deletePalette(
	state: { colorPalettes: ColorPalette[]; activeColorPaletteId: string },
	id: string,
): { colorPalettes: ColorPalette[]; activeColorPaletteId: string } {
	const { colorPalettes, activeColorPaletteId } = state;
	if (isBuiltInPalette(id) || !colorPalettes.some((p) => p.id === id)) {
		return { colorPalettes: [...colorPalettes], activeColorPaletteId };
	}
	const remaining = colorPalettes.filter((p) => p.id !== id);
	let active = activeColorPaletteId;
	if (activeColorPaletteId === id) {
		const fallback = DEFAULT_SETTINGS.activeColorPaletteId;
		if (remaining.some((p) => p.id === fallback)) active = fallback;
		else if (remaining.length > 0) active = remaining[0].id;
	}
	return { colorPalettes: remaining, activeColorPaletteId: active };
}
