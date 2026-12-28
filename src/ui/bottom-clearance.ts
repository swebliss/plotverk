// Pure — no Obsidian imports.
//
// How far a bar at the bottom of a view must lift its contents so nothing
// covers them: the iPhone home bar (the safe area) and Obsidian's own
// floating mobile toolbar, which on phones floats OVER the bottom of the view.

/** Only things floating this close to the bottom count, and the lift never grows past it. */
export const MAX_BOTTOM_LIFT = 160;

/**
 * @param viewBottom    where the view (and so the bar) ends on screen, px from the top
 * @param safeBottom    the lowest usable point inside the safe area, px from the top
 *                      (the caller's probe already keeps a small margin from the edge)
 * @param overlayTops   tops of things floating over the bottom of the screen, px from the top
 * @param gap           breathing room above a floating toolbar
 * @returns px to add under the bar's contents: 0 when nothing is in the way, at most MAX_BOTTOM_LIFT
 */
export function bottomClearance(viewBottom: number, safeBottom: number, overlayTops: number[], gap = 8): number {
	if (!Number.isFinite(viewBottom) || viewBottom <= 0) return 0;
	let usable = Number.isFinite(safeBottom) ? safeBottom : viewBottom;
	for (const top of overlayTops) {
		// Something higher up (a toolbar above the keyboard, a panel) is not in the bar's way.
		if (Number.isFinite(top) && top < viewBottom && top >= viewBottom - MAX_BOTTOM_LIFT) {
			usable = Math.min(usable, top - gap);
		}
	}
	return Math.min(MAX_BOTTOM_LIFT, Math.max(0, Math.ceil(viewBottom - usable)));
}
