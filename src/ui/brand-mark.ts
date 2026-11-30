/**
 * Plotverk's leaf mark and drawn name ("Plot" in the book face, "verk" in the
 * interface face). Built with createSvg / createSpan, never innerHTML.
 */

const LEAF_LINE = 'M6.25 21V14C6.25 7.75 10.5 3.25 19.75 3.25C19.75 10.75 15.25 14 6.25 14';
const LEAF_FILL = 'M6.25 14C6.25 7.75 10.5 3.25 19.75 3.25C19.75 10.75 15.25 14 6.25 14Z';

/**
 * Ribbon icon for `addIcon('sg-leaf', LEAF_ICON_SVG)`. Obsidian draws icon content
 * in a 100×100 box, so the 24-box path is scaled up; the line keeps its 1.8 weight.
 */
export const LEAF_ICON_SVG =
	'<g transform="scale(4.1667)" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
	`<path d="${LEAF_LINE}"/></g>`;

/** The leaf on its own. `soft` adds the 15% fill — only for large sizes. */
export function createLeafMark(parent: HTMLElement, cls: string, soft = false): SVGSVGElement {
	const svg = parent.createSvg('svg', {
		cls: ['pv-leaf', cls],
		attr: { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
	});
	if (soft) svg.createSvg('path', { cls: 'pv-leaf-fill', attr: { d: LEAF_FILL } });
	svg.createSvg('path', { cls: 'pv-leaf-line', attr: { d: LEAF_LINE } });
	return svg;
}

/** The drawn name: "Plot" (book face) + "verk" (interface face). */
export function createWordmark(parent: HTMLElement): HTMLSpanElement {
	const wm = parent.createSpan({ cls: 'pv-wordmark', attr: { 'aria-label': 'Plotverk' } });
	wm.createSpan({ cls: 'pv-wordmark-plot', text: 'Plot', attr: { 'aria-hidden': 'true' } });
	wm.createSpan({ cls: 'pv-wordmark-verk', text: 'verk', attr: { 'aria-hidden': 'true' } });
	return wm;
}

/** Mark + name side by side. Size it with font-size on the returned element. */
export function createLockup(parent: HTMLElement, cls: string): HTMLSpanElement {
	const lockup = parent.createSpan({ cls: ['pv-lockup', cls] });
	createLeafMark(lockup, 'pv-lockup-mark');
	createWordmark(lockup);
	return lockup;
}

/**
 * Writes a sentence that contains "Plotverk" (e.g. "Welcome to Plotverk") with the
 * name drawn. Words come from the translation as-is; if the name isn't in it, the
 * sentence stays plain text.
 */
export function appendWithWordmark(el: HTMLElement, sentence: string): void {
	const at = sentence.indexOf('Plotverk');
	if (at < 0) {
		el.appendText(sentence);
		return;
	}
	const before = sentence.slice(0, at);
	const after = sentence.slice(at + 'Plotverk'.length);
	if (before) el.appendText(before);
	createWordmark(el);
	if (after) el.appendText(after);
}
