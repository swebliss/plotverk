/**
 * Mouse and touch drags that always end. Pure of Obsidian, so it is tested under Node.
 *
 * On a Mac, Ctrl + click is a right-click but arrives as a press of the LEFT button, and the
 * menu it opens can swallow the release. A drag that only waited for the release then stayed
 * stuck to the mouse.
 */

/** A press that may start a drag: the main button, and not a Mac's Ctrl + click. */
export function isMainPress(e: { button: number; ctrlKey: boolean }, isMac: boolean): boolean {
	return e.button === 0 && !(isMac && e.ctrlKey);
}

export interface PointerDragHandlers {
	move: (e: PointerEvent) => void;
	/** Let go: keep the result. */
	up: (e: PointerEvent) => void;
	/** Broken off: put everything back. */
	cancel: () => void;
}

let cancelRunning: (() => void) | null = null;

/** Break off the drag that is going on, if any (its view closes, or another drag starts). */
export function cancelPointerDrag(): void {
	cancelRunning?.();
}

/**
 * Follows one press until it ends. Exactly one of `up` and `cancel` is called, once, after the
 * listeners are gone. A mouse drag is also broken off when a menu opens, when the window loses
 * focus, and when the mouse moves with its button already up (the release never arrived).
 */
export function startPointerDrag(doc: Document, pointerType: string, on: PointerDragHandlers): void {
	cancelPointerDrag();
	const win = doc.defaultView;
	const mouse = pointerType === 'mouse';
	const stop = (): void => {
		doc.removeEventListener('pointermove', onMove);
		doc.removeEventListener('pointerup', onUp);
		doc.removeEventListener('pointercancel', cancel);
		doc.removeEventListener('contextmenu', cancel, { capture: true });
		win?.removeEventListener('blur', cancel);
		if (cancelRunning === cancel) cancelRunning = null;
	};
	const cancel = (): void => {
		stop();
		on.cancel();
	};
	const onMove = (e: PointerEvent): void => {
		if (mouse && (e.buttons & 1) === 0) {
			cancel();
			return;
		}
		on.move(e);
	};
	const onUp = (e: PointerEvent): void => {
		stop();
		on.up(e);
	};
	doc.addEventListener('pointermove', onMove);
	doc.addEventListener('pointerup', onUp);
	doc.addEventListener('pointercancel', cancel);
	if (mouse) {
		// Touch is left out: a held finger opens a menu event of its own on some phones.
		doc.addEventListener('contextmenu', cancel, { capture: true });
		win?.addEventListener('blur', cancel);
	}
	cancelRunning = cancel;
}
