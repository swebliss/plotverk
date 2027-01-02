import { cancelPointerDrag, isMainPress, startPointerDrag } from './pointer-drag';

function setup(pointerType = 'mouse') {
	const win = new EventTarget();
	const doc = Object.assign(new EventTarget(), { defaultView: win });
	const calls: string[] = [];
	const start = (name = ''): void => startPointerDrag(doc as unknown as Document, pointerType, {
		move: () => calls.push(`${name}move`),
		up: () => calls.push(`${name}up`),
		cancel: () => calls.push(`${name}cancel`),
	});
	const fire = (type: string, buttons = 1): void => { doc.dispatchEvent(Object.assign(new Event(type), { buttons })); };
	return { win, calls, start, fire };
}

afterEach(() => cancelPointerDrag());

describe('isMainPress', () => {
	it('takes the left button, and never the right one', () => {
		expect(isMainPress({ button: 0, ctrlKey: false }, true)).toBe(true);
		expect(isMainPress({ button: 2, ctrlKey: false }, true)).toBe(false);
	});
	it('reads Ctrl + click as a right-click on a Mac only', () => {
		expect(isMainPress({ button: 0, ctrlKey: true }, true)).toBe(false);
		expect(isMainPress({ button: 0, ctrlKey: true }, false)).toBe(true);
	});
});

describe('startPointerDrag', () => {
	it('moves and drops as usual, and hears nothing afterwards', () => {
		const { calls, start, fire, win } = setup();
		start();
		fire('pointermove');
		fire('pointerup', 0);
		fire('pointermove');
		fire('contextmenu');
		win.dispatchEvent(new Event('blur'));
		expect(calls).toEqual(['move', 'up']);
	});
	it('breaks off once when a menu opens', () => {
		const { calls, start, fire } = setup();
		start();
		fire('pointermove');
		fire('contextmenu');
		fire('pointermove');
		fire('pointerup', 0);
		expect(calls).toEqual(['move', 'cancel']);
	});
	it('breaks off when the release never arrived', () => {
		const { calls, start, fire } = setup();
		start();
		fire('pointermove', 0);
		fire('pointermove', 0);
		expect(calls).toEqual(['cancel']);
	});
	it('breaks off when the window loses focus', () => {
		const { calls, start, win } = setup();
		start();
		win.dispatchEvent(new Event('blur'));
		expect(calls).toEqual(['cancel']);
	});
	it('ends the first drag before a second one starts', () => {
		const { calls, start, fire } = setup();
		start('a-');
		start('b-');
		fire('pointermove');
		fire('pointerup', 0);
		expect(calls).toEqual(['a-cancel', 'b-move', 'b-up']);
	});
	it('leaves a finger drag alone when a menu event comes', () => {
		const { calls, start, fire } = setup('touch');
		start();
		fire('contextmenu');
		fire('pointermove', 0);
		fire('pointerup', 0);
		expect(calls).toEqual(['move', 'up']);
	});
});
