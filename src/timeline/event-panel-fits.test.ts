import { readFileSync } from 'fs';
import { join } from 'path';

// The Story Timeline's event panel lives in the Timeline's own tab. Sized by the
// window (100vw), it ran out of view beside an open sidebar, its × included.
const css = readFileSync(join(__dirname, '../../styles.css'), 'utf8').replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]*\.sg-tl-editor(?:\.is-open)?)\s*\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));

test('the event panel is never sized by the window width', () => {
	expect(rules.length).toBeGreaterThanOrEqual(4);
	for (const rule of rules) expect(rule.body).not.toMatch(/width:[^;]*100vw/);
});

test('in a small computer window it stays inside the Timeline, above the status bar', () => {
	const small = rules.find((r) => r.selector.endsWith('body:not(.is-mobile) .sg-tl-editor'));
	expect(small?.body).toContain('position: absolute');
	expect(small?.body).toContain('max-height: 100%');
});
