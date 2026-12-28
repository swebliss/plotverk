import { readFileSync } from 'fs';
import { join } from 'path';
import { DEFAULT_SETTINGS } from '../default-settings';
import { mergeSettings } from './settings-merge';
import { applyLookClass, LOOK_OBSIDIAN_CLASS, normalizeLook } from './look';

describe('normalizeLook', () => {
	it('follows Obsidian only when that was clearly chosen', () => {
		expect(normalizeLook('obsidian')).toBe('obsidian');
		for (const v of ['plotverk', undefined, null, '', 'Obsidian', true, {}]) expect(normalizeLook(v)).toBe('plotverk');
	});

	it('settings saved before this option existed load as the own look', () => {
		expect(mergeSettings(DEFAULT_SETTINGS, { gridFolder: 'x' }).look).toBe('plotverk');
		expect(mergeSettings(DEFAULT_SETTINGS, { look: 'obsidian' }).look).toBe('obsidian');
	});
});

describe('applyLookClass', () => {
	const fakeBody = () => {
		const names = new Set<string>();
		return { names, classList: { toggle: (n: string, on: boolean) => (on ? names.add(n) : names.delete(n)) } };
	};

	it('reaches every window, and comes off again', () => {
		const bodies = [fakeBody(), fakeBody()];
		applyLookClass(bodies, 'obsidian');
		expect(bodies.every((b) => b.names.has(LOOK_OBSIDIAN_CLASS))).toBe(true);
		applyLookClass(bodies, 'plotverk');
		expect(bodies.every((b) => b.names.size === 0)).toBe(true);
	});
});

describe('the styles of "Follow my Obsidian theme"', () => {
	const css = readFileSync(join(__dirname, '../../styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const at = css.indexOf(`body.${LOOK_OBSIDIAN_CLASS}`);

	it('every selector sits under the body class, so the own look is untouched', () => {
		expect(at).toBeGreaterThan(-1);
		const selectors = css.slice(at).split('}').map((rule) => rule.split('{')[0].trim()).filter(Boolean);
		expect(selectors.length).toBeGreaterThan(5);
		for (const list of selectors) {
			for (const sel of list.split(/,\s*(?=body)/)) expect(sel).toMatch(/^body\.pv-look-obsidian[\s:.]?/);
		}
	});
});
