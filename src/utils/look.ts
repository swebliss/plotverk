/**
 * Which look Plotverk wears: its own clean look, or the writer's Obsidian theme.
 * The styles hang on one body class (see "Look: follow my Obsidian theme" at the
 * end of styles.css). Pure (no Obsidian imports) so it can be unit-tested.
 */

export type PlotverkLook = 'plotverk' | 'obsidian';

/** On every window's body while Plotverk follows the Obsidian theme. */
export const LOOK_OBSIDIAN_CLASS = 'pv-look-obsidian';

/** Anything but a clear "obsidian" (missing, old or damaged settings) is Plotverk's own look. */
export function normalizeLook(saved: unknown): PlotverkLook {
	return saved === 'obsidian' ? 'obsidian' : 'plotverk';
}

/** Put the look on (or take it off) each window's body. */
export function applyLookClass(
	bodies: Iterable<{ classList: { toggle(name: string, force: boolean): unknown } }>,
	saved: unknown
): void {
	const on = normalizeLook(saved) === 'obsidian';
	for (const body of bodies) body.classList.toggle(LOOK_OBSIDIAN_CLASS, on);
}
