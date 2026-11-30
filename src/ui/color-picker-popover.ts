/**
 * Color picker for Plotverk.
 *
 *   InlineColorPicker  — a premium HSV picker (saturation/value square, hue
 *                        slider, hex field, saved-palette dropdown, and a
 *                        persistent "Saved colors" strip). Mounts into any
 *                        container; used inline in the card editor.
 *   ColorPickerPopover — floating wrapper around InlineColorPicker, used for
 *                        right-click card / row / column color picking.
 */

import { setStaticMarkup } from '../utils/dom-html';
import { BUILT_IN_PALETTE_IDS } from '../utils/palettes';
import { t } from '../i18n';

let _recentColors: string[] = [];
const MAX_RECENT = 8;

/** Cleanup for the currently-open popover, so a new `show()` can release the
 *  previous instance's own listeners (and its stale `onCommit` closure)
 *  before opening another — see ColorPickerPopover.show(). */
let activeCleanup: (() => void) | null = null;

export const GRADIENT_NAMES: Record<string, string> = {
	'linear-gradient(135deg, #C165DD 0%, #5C27FE 100%)': 'Lavender Light',
	'linear-gradient(135deg, #FAD6A5 0%, #F06966 100%)': 'Peachy',
	'linear-gradient(135deg, #FA7CBB 0%, #F14658 100%)': 'Lovebomb',
	'linear-gradient(135deg, #9055FF 0%, #13E2DA 100%)': 'FreshFish',
	'linear-gradient(135deg, #D6FF7F 0%, #00B3CC 100%)': 'Bermuda',
	'linear-gradient(135deg, #30BE96 0%, #402565 100%)': 'Monster',
	'linear-gradient(135deg, #638BAB 0%, #27526F 100%)': 'Blue Lagune',
	'linear-gradient(135deg, #F36265 0%, #961276 100%)': 'Purple-Popp',
	'linear-gradient(135deg, #EDE8D8 0%, #F5F2E8 100%)': 'Sunflower',
	'linear-gradient(135deg, #D8D0DC 0%, #E4DDE8 100%)': 'Tulip',
	'linear-gradient(135deg, #Fdfbfb 0%, #ebedee 100%)': 'Snow',
	'linear-gradient(135deg, #d299c2 0%, #fef9d7 100%)': 'Cotton Candy',
	'linear-gradient(135deg, #fdfcfb 0%, #e2d1c3 100%)': 'Vanilla',
	'linear-gradient(135deg, #f5efef 0%, #feada6 100%)': 'Salmon Dust',
	'linear-gradient(135deg, #fda085 0%, #f6d365 100%)': 'Sun-Morning',
	'linear-gradient(135deg, #fad0c4 0%, #ff9a9e 100%)': 'Cream Peach',
	'linear-gradient(135deg, #c1dfc4 0%, #deecdd 100%)': 'Spring Green',
	'linear-gradient(135deg, #DCD9D4 0%, #d0ded9 100%)': 'Cotton',
	'linear-gradient(135deg, #EADFDF 0%, #ECE2DF 100%)': 'Elegance',
	'linear-gradient(135deg, #CDDCDC 0%, #d9e5e5 100%)': 'Bleech',
	'linear-gradient(135deg, #e4efe9 0%, #93a5cf 100%)': 'Clean Mirror',
	'linear-gradient(135deg, #D5Dee7 0%, #E2E7Ed 100%)': 'Cold',
	'linear-gradient(135deg, #FFE6FA 0%, #E3FDF5 100%)': 'Pearl',
	'linear-gradient(135deg, #FFFEFF 0%, #D7FFFE 100%)': 'Ice',
	'linear-gradient(135deg, #d4d4b1 0%, #c1c161 100%)': 'Algae',
	'linear-gradient(135deg, #ffffff 0%, #dfe9f3 100%)': 'Glass',
	'linear-gradient(135deg, #ffdde1 0%, #ee9ca9 100%)': 'Soft Rose',
	'linear-gradient(135deg, #f3e7e9 0%, #dad4ec 100%)': 'Dreams',
	'linear-gradient(135deg, #abecd6 0%, #fbed96 100%)': 'Meadow',
	'linear-gradient(135deg, #80d0c7 0%, #13549a 100%)': 'Aqua',
	'linear-gradient(135deg, #f77062 0%, #fe6196 100%)': 'Popsicle',
	'linear-gradient(135deg, #FFC796 0%, #FF6B95 100%)': 'Savanna Sunset',
	'linear-gradient(135deg, #FF8FC4 0%, #FF5BAD 100%)': 'Flamingo',
	'linear-gradient(135deg, #CF94FF 0%, #A855FF 100%)': 'Grape',
	'linear-gradient(135deg, #7EC8FF 0%, #5B9FFF 100%)': 'Bluebird',
	'linear-gradient(135deg, #FFE566 0%, #FFAB45 100%)': 'Citrus',
	'linear-gradient(135deg, #FF9B7A 0%, #FF5E7A 100%)': 'Coral',
	'linear-gradient(135deg, #FF9955 0%, #FF3311 100%)': 'Ember',
	'linear-gradient(135deg, #55FF99 0%, #00BB55 100%)': 'Jungle',
	'linear-gradient(135deg, #FF3366 0%, #33FFCC 100%)': 'Flamingo Bay',
	'linear-gradient(135deg, #FF8800 0%, #0055EE 100%)': 'Papaya',
	'linear-gradient(135deg, #BB00FF 0%, #00FFBB 100%)': 'Parrot',
	'linear-gradient(135deg, #FFCC00 0%, #6600EE 100%)': 'Mango',
	'linear-gradient(135deg, #FF4400 0%, #00AAFF 100%)': 'Toucan',
	'linear-gradient(135deg, #EE0066 0%, #00EEB3 100%)': 'Hibiscus',
	'linear-gradient(135deg, #AAEE00 0%, #EE00AA 100%)': 'Tropicana',
	'linear-gradient(135deg, #FF6644 0%, #4466FF 100%)': 'Sunset Reef',
	'linear-gradient(135deg, #FC6076 0%, #FF9A44 100%)': 'Orange Juice',
	'linear-gradient(135deg, #B7F8DB 0%, #50A7C2 100%)': 'Cyan Sea',
	'linear-gradient(135deg, #f4d03f 0%, #16a085 100%)': 'Palmtree',
	'linear-gradient(135deg, #aBcaba 0%, #5d4157 100%)': 'Supernatural',
	'linear-gradient(135deg, #f78ca0 0%, #fe9a8b 100%)': 'Bliss Pink',
	'radial-gradient(at 20% 30%, hsla(28, 100%, 74%, 0.7) 0px, transparent 80%), radial-gradient(at 80% 20%, hsla(189, 100%, 56%, 0.7) 0px, transparent 80%), radial-gradient(at 70% 80%, hsla(340, 100%, 76%, 0.7) 0px, transparent 80%), radial-gradient(at 10% 90%, hsla(269, 100%, 77%, 0.6) 0px, transparent 80%)': 'Explosion',
};

function addRecent(color: string): void {
	_recentColors = [color, ..._recentColors.filter((c) => c !== color)].slice(0, MAX_RECENT);
}

// ── Color math ────────────────────────────────────────────────────────────────

function isHex(c: string): boolean {
	return /^#[0-9a-fA-F]{6}$/.test(c);
}

function clamp(n: number, lo: number, hi: number): number {
	return Math.min(hi, Math.max(lo, n));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
	const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
	return result ? {
		r: parseInt(result[1], 16),
		g: parseInt(result[2], 16),
		b: parseInt(result[3], 16),
	} : null;
}

function rgbToHex(r: number, g: number, b: number): string {
	return '#' + [r, g, b].map((x) => {
		const hex = Math.round(clamp(x, 0, 255)).toString(16);
		return hex.length === 1 ? '0' + hex : hex;
	}).join('');
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
	r /= 255; g /= 255; b /= 255;
	const max = Math.max(r, g, b), min = Math.min(r, g, b);
	const d = max - min;
	let h = 0;
	if (d !== 0) {
		if (max === r) h = ((g - b) / d) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		h *= 60;
		if (h < 0) h += 360;
	}
	return { h, s: max === 0 ? 0 : d / max, v: max };
}

function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
	const c = v * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = v - c;
	let r = 0, g = 0, b = 0;
	if (h < 60) { r = c; g = x; }
	else if (h < 120) { r = x; g = c; }
	else if (h < 180) { g = c; b = x; }
	else if (h < 240) { g = x; b = c; }
	else if (h < 300) { r = x; b = c; }
	else { r = c; b = x; }
	return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
	const rgb = hexToRgb(hex);
	if (!rgb) return { h: 0, s: 0, v: 1 };
	return rgbToHsv(rgb.r, rgb.g, rgb.b);
}

function hsvToHex(h: number, s: number, v: number): string {
	const { r, g, b } = hsvToRgb(h, s, v);
	return rgbToHex(r, g, b);
}

function hueHex(h: number): string {
	return hsvToHex(h, 1, 1);
}

// Minimal DOM helpers (no Obsidian dependency)
function el<K extends keyof HTMLElementTagNameMap>(
	tag: K, cls: string, parent?: HTMLElement, text?: string
): HTMLElementTagNameMap[K] {
	const e = createEl(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	parent?.appendChild(e);
	return e;
}

function div(cls: string, parent?: HTMLElement, text?: string): HTMLDivElement {
	return el('div', cls, parent, text);
}

const CARET_ICON = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3.5l3 3 3-3"/></svg>';

/** Swatches shown in the palette preview row of the drop-down. */
const MENU_PREVIEW_COUNT = 8;

function isGradientColor(c: string): boolean {
	return typeof c === 'string' && c.includes('gradient(');
}

/** A palette counts as a gradient palette when most of its colours are gradients. */
function isGradientPalette(p: { colors: string[] }): boolean {
	const colors = p.colors ?? [];
	if (colors.length === 0) return false;
	return colors.filter(isGradientColor).length * 2 > colors.length;
}

const SOLID_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor"/></svg>';
const GRAD_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 2a6 6 0 0 0 0 12z" fill="currentColor" fill-opacity="0.3"/><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor"/></svg>';

/** Parse a two-stop linear gradient back into editable parts. */
function parseLinearGradient(str: string): { angle: number; c1: string; c2: string } | null {
	if (typeof str !== 'string') return null;
	const m = /^linear-gradient\(\s*(-?\d+(?:\.\d+)?)deg\s*,\s*(#[0-9a-fA-F]{6})\b[^,]*,\s*(#[0-9a-fA-F]{6})\b/.exec(str.trim());
	return m ? { angle: parseFloat(m[1]), c1: m[2], c2: m[3] } : null;
}

/** A pleasant default second stop for a new gradient (hue-shifted from the first). */
function secondStop(hex: string): string {
	const hsv = hexToHsv(hex);
	return hsvToHex((hsv.h + 40) % 360, Math.max(0.4, hsv.s), hsv.v);
}

export type CreatedPalette = { id: string; name: string; colors: string[] };

// ── Inline HSV color picker ─────────────────────────────────────────────────────

export interface InlineColorPickerOptions {
	currentColor: string;
	palettes: Array<{ id: string; name: string; colors: string[] }>;
	activePaletteId: string;
	savedColors: string[];
	onSaveColor: (color: string) => void;
	onRemoveSaved: (color: string) => void;
	onChange: (color: string) => void;
	/** Promote the given colors into a new saved palette; returns the created palette (or null). */
	onCreatePalette?: (colors: string[]) => CreatedPalette | null;
}

export class InlineColorPicker {
	private _el: HTMLElement;
	private _opts: InlineColorPickerOptions;
	private _mode: 'solid' | 'gradient' = 'solid';
	private _h = 0;
	private _s = 0;
	private _v = 1;
	private _stops: [string, string] = ['#7c69c8', '#13e2da'];
	private _angle = 135;
	private _activeStop = 0;
	private _value: string;
	private _saved: string[];
	private _activePaletteId: string;

	private _tabSolid!: HTMLButtonElement;
	private _tabGrad!: HTMLButtonElement;
	private _gradPanel!: HTMLElement;
	private _gradPreview!: HTMLElement;
	private _stopEls: HTMLButtonElement[] = [];
	private _angleInput!: HTMLInputElement;
	private _angleLabel!: HTMLElement;
	private _sv!: HTMLElement;
	private _svThumb!: HTMLElement;
	private _hueThumb!: HTMLElement;
	private _dot!: HTMLElement;
	private _hexInput!: HTMLInputElement;
	private _palMenu!: HTMLElement;
	private _palNameBtn!: HTMLButtonElement;
	private _palNameText!: HTMLElement;
	private _colorName!: HTMLElement;
	private _palGrid!: HTMLElement;
	private _showAllBtn!: HTMLButtonElement;
	private _showAll = false;
	private _activePal: CreatedPalette | undefined;
	private _savedGrid!: HTMLElement;
	private _saveAsBtn!: HTMLButtonElement;

	constructor(container: HTMLElement, opts: InlineColorPickerOptions) {
		this._el = container;
		this._opts = opts;
		this._value = opts.currentColor;
		this._saved = [...opts.savedColors];
		this._activePaletteId = opts.activePaletteId;
		this._initFromValue(opts.currentColor);
		this._build();
		this._initialRender();
	}

	/** Seed mode + stops + HSV from an incoming color (hex or gradient). */
	private _initFromValue(color: string): void {
		const g = parseLinearGradient(color);
		if (g) {
			this._mode = 'gradient';
			this._stops = [g.c1, g.c2];
			this._angle = g.angle;
			this._activeStop = 0;
			const hsv = hexToHsv(g.c1);
			this._h = hsv.h; this._s = hsv.s; this._v = hsv.v;
		} else if (isHex(color)) {
			this._mode = 'solid';
			const hsv = hexToHsv(color);
			this._h = hsv.h; this._s = hsv.s; this._v = hsv.v;
		} else {
			this._mode = 'solid';
		}
	}

	private _activeStopHex(): string {
		return hsvToHex(this._h, this._s, this._v);
	}

	private _gradientStr(): string {
		return `linear-gradient(${Math.round(this._angle)}deg, ${this._stops[0]} 0%, ${this._stops[1]} 100%)`;
	}

	// ── Build ──────────────────────────────────────────────────────────────────
	private _build(): void {
		this._el.classList.add('sg-cpick');

		// Three parts, top to bottom: ready-made palette, mix your own, saved colors.
		const palZone = div('sg-cpick-zone sg-cpick-zone--pal', this._el);
		const mixZone = div('sg-cpick-zone sg-cpick-zone--mix', this._el);
		const savedZone = div('sg-cpick-zone sg-cpick-zone--saved', this._el);

		// Palette head: the palette's name is the button that opens the list;
		// the chosen colour's name (gradients have names) sits beside it.
		const palHead = div('sg-cpick-pal-head', palZone);
		this._palNameBtn = el('button', 'sg-cpick-pal-name', palHead);
		this._palNameBtn.type = 'button';
		this._palNameBtn.title = t('colorPicker.palette.openHint');
		this._palNameBtn.setAttribute('aria-expanded', 'false');
		this._palNameText = el('span', 'sg-cpick-pal-name-text', this._palNameBtn, '');
		const caret = el('span', 'sg-cpick-pal-caret', this._palNameBtn);
		setStaticMarkup(caret, CARET_ICON);
		this._palNameBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			this._togglePalMenu();
		});
		this._colorName = el('span', 'sg-cpick-color-name', palHead, '');

		// Palette list (in-flow, grouped: Your palettes / Colors / Gradients)
		this._palMenu = div('sg-cpick-pal-menu sg-cpick-collapsed', palZone);

		// Swatches of the open palette: two rows, the rest behind "Show all"
		this._palGrid = div('sg-cpick-palgrid', palZone);
		this._showAllBtn = el('button', 'sg-cpick-text-btn sg-cpick-text-btn--muted sg-cpick-show-all', palZone);
		this._showAllBtn.type = 'button';
		this._showAllBtn.addEventListener('click', () => {
			this._showAll = !this._showAll;
			const active = this._resolveActivePalette();
			if (active) this._renderPaletteGrid(active);
		});

		// Mode tabs: Solid | Gradient
		const tabs = div('sg-cpick-tabs', mixZone);
		this._tabSolid = el('button', 'sg-cpick-tab', tabs);
		this._tabSolid.type = 'button';
		setStaticMarkup(this._tabSolid, SOLID_ICON);
		el('span', '', this._tabSolid, t('colorPicker.mode.solid'));
		this._tabSolid.addEventListener('click', () => this._setMode('solid', true));
		this._tabGrad = el('button', 'sg-cpick-tab', tabs);
		this._tabGrad.type = 'button';
		setStaticMarkup(this._tabGrad, GRAD_ICON);
		el('span', '', this._tabGrad, t('colorPicker.mode.gradient'));
		this._tabGrad.addEventListener('click', () => this._setMode('gradient', true));

		// Gradient panel: live preview bar with two stops + angle
		this._gradPanel = div('sg-cpick-grad sg-cpick-collapsible', mixZone);
		this._gradPreview = div('sg-cpick-grad-preview', this._gradPanel);
		[0, 1].forEach((i) => {
			const st = el('button', 'sg-cpick-stop', this._gradPreview);
			st.type = 'button';
			st.title = i === 0 ? t('colorPicker.gradient.start') : t('colorPicker.gradient.end');
			st.addEventListener('click', (e) => { e.stopPropagation(); this._selectStop(i); });
			this._stopEls[i] = st;
		});
		const angleRow = div('sg-cpick-angle-row', this._gradPanel);
		el('span', 'sg-cpick-mini-label', angleRow, t('colorPicker.gradient.angle'));
		this._angleInput = el('input', 'sg-cpick-angle', angleRow);
		this._angleInput.type = 'range';
		this._angleInput.min = '0';
		this._angleInput.max = '360';
		this._angleInput.step = '5';
		this._angleInput.value = String(this._angle);
		this._angleInput.addEventListener('input', () => {
			this._angle = parseInt(this._angleInput.value, 10) || 0;
			this._value = this._gradientStr();
			this._syncUI();
			this._opts.onChange(this._value);
		});
		this._angleLabel = el('span', 'sg-cpick-angle-val', angleRow, `${this._angle}°`);

		// Saturation / value square (edits the solid color, or the active gradient stop)
		this._sv = div('sg-cpick-sv', mixZone);
		this._svThumb = div('sg-cpick-sv-thumb', this._sv);
		this._attachDrag(this._sv, (x, y, rect) => {
			this._s = clamp((x - rect.left) / rect.width, 0, 1);
			this._v = clamp(1 - (y - rect.top) / rect.height, 0, 1);
			this._commitHsv();
		});

		// Hue slider
		const hue = div('sg-cpick-hue', mixZone);
		this._hueThumb = div('sg-cpick-hue-thumb', hue);
		this._attachDrag(hue, (x, _y, rect) => {
			this._h = clamp((x - rect.left) / rect.width, 0, 1) * 360;
			this._commitHsv();
		});

		// Hex row: preview dot + hex input
		const hexRow = div('sg-cpick-hex-row', mixZone);
		this._dot = div('sg-cpick-dot', hexRow);

		this._hexInput = el('input', 'sg-cpick-hex', hexRow);
		this._hexInput.type = 'text';
		this._hexInput.spellcheck = false;
		this._hexInput.maxLength = 7;
		this._hexInput.setAttribute('aria-label', t('colorPicker.hexAria'));
		this._hexInput.addEventListener('input', () => {
			let v = this._hexInput.value.trim();
			if (v && !v.startsWith('#')) v = '#' + v;
			if (isHex(v)) {
				const hsv = hexToHsv(v);
				this._h = hsv.h; this._s = hsv.s; this._v = hsv.v;
				this._commitHsv(true);
			}
		});

		// Saved colors header (minimal text actions) + grid
		const savedHdr = div('sg-cpick-saved-hdr', savedZone);
		el('span', 'sg-cpick-saved-label', savedHdr, t('colorPicker.saved.title'));
		const savedActions = div('sg-cpick-saved-actions', savedHdr);
		const addBtn = el('button', 'sg-cpick-text-btn', savedActions);
		addBtn.type = 'button';
		el('span', 'sg-cpick-plus', addBtn, '+');
		addBtn.append(' ' + t('colorPicker.saved.add'));
		addBtn.addEventListener('click', () => {
			if (this._saved.includes(this._value)) { this._flash(this._value); return; }
			this._saved = [this._value, ...this._saved].slice(0, 32);
			this._opts.onSaveColor(this._value);
			this._renderSaved();
			this._flash(this._value);
		});
		this._saveAsBtn = el('button', 'sg-cpick-text-btn sg-cpick-text-btn--muted', savedActions);
		this._saveAsBtn.type = 'button';
		this._saveAsBtn.textContent = t('colorPicker.saved.saveAsPalette');
		this._saveAsBtn.title = t('colorPicker.saved.saveAsPaletteHint');
		this._saveAsBtn.addEventListener('click', () => this._saveAsPalette());
		if (!this._opts.onCreatePalette) this._saveAsBtn.hide();

		this._savedGrid = div('sg-cpick-saved-grid', savedZone);
		this._renderSaved();
	}

	/** First paint — set mode + active palette without animation. */
	private _initialRender(): void {
		this._applyModeUI();
		this._setCollapsed(this._gradPanel, this._mode !== 'gradient', false);
		this._renderPaletteGrid(this._resolveActivePalette());
		this._syncUI();
	}

	private _resolveActivePalette(): CreatedPalette | undefined {
		// A palette just made with "Save as palette" may not be in the list
		// this picker was opened with, so the one on screen wins.
		if (this._activePal && this._activePal.id === this._activePaletteId) return this._activePal;
		const palettes = this._opts.palettes ?? [];
		return palettes.find((p) => p.id === this._activePaletteId) ?? palettes[0];
	}

	// ── Solid / Gradient mode ────────────────────────────────────────────────────
	private _setMode(mode: 'solid' | 'gradient', animate: boolean): void {
		if (this._mode === mode) return;
		this._mode = mode;
		if (mode === 'gradient') {
			if (isHex(this._value)) this._stops = [this._value, secondStop(this._value)];
			this._activeStop = 0;
			const hsv = hexToHsv(this._stops[0]);
			this._h = hsv.h; this._s = hsv.s; this._v = hsv.v;
			this._value = this._gradientStr();
		} else {
			this._value = this._activeStopHex();
		}
		this._applyModeUI();
		this._setCollapsed(this._gradPanel, mode !== 'gradient', animate);
		this._syncUI();
		this._opts.onChange(this._value);
	}

	private _applyModeUI(): void {
		this._tabSolid.classList.toggle('sg-cpick-tab--active', this._mode === 'solid');
		this._tabGrad.classList.toggle('sg-cpick-tab--active', this._mode === 'gradient');
	}

	private _selectStop(i: number): void {
		this._activeStop = i;
		const hsv = hexToHsv(this._stops[i]);
		this._h = hsv.h; this._s = hsv.s; this._v = hsv.v;
		this._syncUI();
	}

	// ── Drag (pointer events; works mouse + touch) ───────────────────────────────
	private _attachDrag(
		target: HTMLElement,
		onMove: (x: number, y: number, rect: DOMRect) => void
	): void {
		const run = (e: PointerEvent) => onMove(e.clientX, e.clientY, target.getBoundingClientRect());
		target.addEventListener('pointerdown', (e) => {
			e.preventDefault();
			target.setPointerCapture(e.pointerId);
			target.classList.add('sg-cpick-dragging');
			run(e);
			const move = (ev: PointerEvent) => run(ev);
			const up = () => {
				target.classList.remove('sg-cpick-dragging');
				target.removeEventListener('pointermove', move);
				target.removeEventListener('pointerup', up);
			};
			target.addEventListener('pointermove', move);
			target.addEventListener('pointerup', up);
		});
	}

	// ── State → UI ───────────────────────────────────────────────────────────────
	private _commitHsv(fromHex = false): void {
		const hex = this._activeStopHex();
		if (this._mode === 'gradient') {
			this._stops[this._activeStop] = hex;
			this._value = this._gradientStr();
		} else {
			this._value = hex;
		}
		this._syncUI(fromHex);
		this._opts.onChange(this._value);
	}

	/** Apply a raw color (hex or gradient) from a swatch — adopts its mode. */
	private _applyRaw(color: string): void {
		this._initFromValue(color);
		this._value = color;
		this._applyModeUI();
		this._setCollapsed(this._gradPanel, this._mode !== 'gradient', true);
		this._syncUI();
		this._opts.onChange(color);
	}

	private _syncUI(skipHexInput = false): void {
		this._sv.style.background =
			`linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0)), ${hueHex(this._h)}`;
		this._svThumb.style.left = `${this._s * 100}%`;
		this._svThumb.style.top = `${(1 - this._v) * 100}%`;
		this._svThumb.style.background = this._activeStopHex();
		this._hueThumb.style.left = `${(this._h / 360) * 100}%`;
		this._hueThumb.style.background = hueHex(this._h);
		this._dot.style.background = this._value;
		if (!skipHexInput && this._hexInput.doc.activeElement !== this._hexInput) {
			this._hexInput.value = this._activeStopHex().toUpperCase();
		}
		if (this._mode === 'gradient') {
			this._gradPreview.style.background = this._gradientStr();
			this._stopEls.forEach((stEl, i) => {
				stEl.style.background = this._stops[i];
				stEl.classList.toggle('sg-cpick-stop--active', i === this._activeStop);
			});
			this._angleLabel.textContent = `${Math.round(this._angle)}°`;
			this._angleInput.value = String(Math.round(this._angle));
		}
		// active highlight across all chips
		this._el.querySelectorAll('.sg-cpick-chip--active').forEach((c) => c.classList.remove('sg-cpick-chip--active'));
		this._el.querySelectorAll<HTMLElement>('.sg-cpick-chip').forEach((c) => {
			if (c.dataset.color === this._value) c.classList.add('sg-cpick-chip--active');
		});
		// Named colours (the gradients have names) show their name beside the palette name.
		this._colorName.textContent = GRADIENT_NAMES[this._value] ?? '';
	}

	// ── Chips / saved colors ─────────────────────────────────────────────────────
	private _chip(parent: HTMLElement, color: string, removable: boolean, onPick: () => void): void {
		const chip = el('button', 'sg-cpick-chip', parent);
		chip.type = 'button';
		chip.style.background = color;
		chip.dataset.color = color;
		chip.title = GRADIENT_NAMES[color] ?? (isHex(color) ? color : '');
		if (color === this._value) chip.classList.add('sg-cpick-chip--active');
		chip.addEventListener('click', onPick);
		if (removable) {
			const x = el('span', 'sg-cpick-chip-x', chip, '×');
			x.addEventListener('click', (e) => {
				e.stopPropagation();
				this._saved = this._saved.filter((c) => c !== color);
				this._opts.onRemoveSaved(color);
				this._renderSaved();
			});
		}
	}

	private _renderSaved(): void {
		this._savedGrid.replaceChildren();
		if (this._saved.length === 0) {
			div('sg-cpick-saved-empty', this._savedGrid, t('colorPicker.saved.empty'));
		} else {
			this._saved.forEach((c) => this._chip(this._savedGrid, c, true, () => this._applyRaw(c)));
		}
		if (this._saveAsBtn) this._saveAsBtn.disabled = this._saved.length === 0;
	}

	private _flash(color: string): void {
		const chip = this._savedGrid.querySelector<HTMLElement>(`.sg-cpick-chip[data-color="${CSS.escape(color)}"]`);
		if (!chip) return;
		chip.classList.remove('sg-cpick-chip--pop');
		void chip.offsetWidth; // restart animation
		chip.classList.add('sg-cpick-chip--pop');
	}

	/** How many swatches fit across two rows (becomes the palette size cap). */
	private _fitCount(): number {
		const w = this._palGrid?.clientWidth || this._savedGrid?.clientWidth || 0;
		const per = 24 + 8; // chip width + gap
		// Before the picker is on screen its width reads 0: the floating picker
		// is built for exactly eight swatches a row.
		const cols = w > 0 ? Math.max(1, Math.floor((w + 8) / per)) : 8;
		return cols * 2;
	}

	private _saveAsPalette(): void {
		if (!this._opts.onCreatePalette || this._saved.length === 0) return;
		const colors = this._saved.slice(0, this._fitCount());
		const pal = this._opts.onCreatePalette(colors);
		if (pal) {
			this._showAll = false;
			this._renderPaletteGrid(pal);
		}
	}

	// ── Active palette grid (body) ────────────────────────────────────────────────
	private _renderPaletteGrid(p: CreatedPalette | undefined): void {
		this._palGrid.replaceChildren();
		if (!p) {
			this._activePal = undefined;
			this._palNameText.textContent = t('colorPicker.palette.fallbackName');
			this._showAllBtn.hide();
			return;
		}
		this._activePal = p;
		this._activePaletteId = p.id;
		this._palNameText.textContent = p.name;
		const colors = p.colors ?? [];
		const cap = this._fitCount();
		(this._showAll ? colors : colors.slice(0, cap)).forEach((c) =>
			this._chip(this._palGrid, c, false, () => this._applyRaw(c))
		);
		// Long palettes (the built-in Gradients holds 31) keep every colour reachable.
		if (colors.length > cap) {
			this._showAllBtn.show();
			this._showAllBtn.textContent = this._showAll ? t('colorPicker.showFewer') : t('colorPicker.showAll', { n: colors.length });
		} else {
			this._showAllBtn.hide();
		}
	}

	/** Smoothly grow/shrink a collapsible section. */
	private _setCollapsed(elm: HTMLElement, collapsed: boolean, animate = true): void {
		// The shut state (max-height: 0) is the .sg-cpick-shut class; the measured
		// heights the animation runs between stay inline.
		if (!animate) {
			elm.classList.toggle('sg-cpick-collapsed', collapsed);
			elm.toggle(!collapsed);
			elm.toggleClass('sg-cpick-shut', collapsed);
			elm.style.removeProperty('max-height');
			return;
		}
		if (collapsed) {
			elm.style.maxHeight = `${elm.scrollHeight}px`;
			void elm.offsetWidth;
			elm.classList.add('sg-cpick-collapsed');
			elm.addClass('sg-cpick-shut');
			elm.style.removeProperty('max-height');
			window.setTimeout(() => {
				if (elm.classList.contains('sg-cpick-collapsed')) elm.hide();
			}, 260);
		} else {
			elm.show();
			elm.classList.remove('sg-cpick-collapsed');
			const h = elm.scrollHeight;
			elm.addClass('sg-cpick-shut');
			void elm.offsetWidth;
			elm.style.maxHeight = `${h}px`;
			window.setTimeout(() => {
				if (!elm.classList.contains('sg-cpick-collapsed')) {
					elm.style.removeProperty('max-height');
					elm.removeClass('sg-cpick-shut');
				}
			}, 260);
		}
	}

	// ── Palette name dropdown ──────────────────────────────────────────────────────
	private _buildPalMenu(): void {
		this._palMenu.replaceChildren();
		const palettes = [...(this._opts.palettes ?? [])];
		if (this._activePal && !palettes.some((p) => p.id === this._activePal?.id)) palettes.push(this._activePal);
		if (palettes.length === 0) {
			div('sg-cpick-saved-empty', this._palMenu, t('colorPicker.palette.empty'));
			return;
		}
		// The writer's own palettes first, then plain colours, then gradients.
		const own = palettes.filter((p) => !BUILT_IN_PALETTE_IDS.has(p.id));
		const builtIn = palettes.filter((p) => BUILT_IN_PALETTE_IDS.has(p.id));
		const groups: Array<[string, typeof palettes]> = [
			[t('colorPicker.group.yours'), own],
			[t('colorPicker.group.colors'), builtIn.filter((p) => !isGradientPalette(p))],
			[t('colorPicker.group.gradients'), builtIn.filter((p) => isGradientPalette(p))],
		];
		for (const [label, list] of groups) {
			if (list.length === 0) continue;
			div('sg-cpick-pal-group', this._palMenu, label);
			list.forEach((p) => this._palMenuItem(p));
		}
	}

	private _palMenuItem(p: CreatedPalette): void {
		const item = el('button', 'sg-cpick-pal-item', this._palMenu);
		item.type = 'button';
		const isActive = p.id === this._activePaletteId;
		if (isActive) {
			item.classList.add('sg-cpick-pal-item--active');
			item.setAttribute('aria-current', 'true');
		}
		el('span', 'sg-cpick-pal-item-name', item, p.name);
		const preview = div('sg-cpick-pal-dots', item);
		const colors = p.colors ?? [];
		colors.slice(0, MENU_PREVIEW_COUNT).forEach((c) => {
			div('sg-cpick-pal-dot', preview).style.background = c;
		});
		if (colors.length > MENU_PREVIEW_COUNT) {
			el('span', 'sg-cpick-pal-count', preview, String(colors.length));
		}
		item.addEventListener('click', () => {
			this._showAll = false;
			this._renderPaletteGrid(p);
			this._closePalMenu();
			this._syncUI();
		});
	}

	private _togglePalMenu(): void {
		if (this._palMenu.classList.contains('sg-cpick-collapsed')) {
			this._buildPalMenu();
			this._palMenu.classList.remove('sg-cpick-collapsed');
			this._palNameBtn.setAttribute('aria-expanded', 'true');
			// Keep the open palette in view inside the scrolling list.
			const on = this._palMenu.querySelector<HTMLElement>('.sg-cpick-pal-item--active');
			if (on) this._palMenu.scrollTop = Math.max(0, on.offsetTop - this._palMenu.offsetTop - 84);
		} else {
			this._closePalMenu();
		}
	}

	private _closePalMenu(): void {
		this._palMenu.classList.add('sg-cpick-collapsed');
		this._palNameBtn?.setAttribute('aria-expanded', 'false');
	}

	// ── Public (inline show/hide controlled by the host) ─────────────────────────
	open(): void {
		this._el.classList.remove('sg-cpick-hidden');
		this._saved = [...this._opts.savedColors];
		this._renderSaved();
		this._closePalMenu();
		this._renderPaletteGrid(this._resolveActivePalette());
		this._syncUI();
		addRecent(this._value);
	}

	close(): void {
		this._el.classList.add('sg-cpick-hidden');
		this._closePalMenu();
	}

	toggle(): void {
		if (this.isOpen()) this.close(); else this.open();
	}

	isOpen(): boolean {
		return !this._el.classList.contains('sg-cpick-hidden');
	}

	updateColor(color: string): void {
		this._applyRaw(color);
	}
}

// ── Floating popover (right-click card / row / column) ──────────────────────────

export interface ColorPickerPopoverOptions {
	currentColor: string;
	palettes: Array<{ id: string; name: string; colors: string[] }>;
	activePaletteId: string;
	savedColors: string[];
	onSaveColor: (color: string) => void;
	onRemoveSaved: (color: string) => void;
	onCreatePalette?: (colors: string[]) => CreatedPalette | null;
	onPreview?: (color: string) => void;
	onCommit: (color: string) => void;
}

export class ColorPickerPopover {
	static show(anchor: HTMLElement, opts: ColorPickerPopoverOptions): void {
		// Release the previous instance's own listeners — not just its DOM
		// node — otherwise its stale `onOutside`/`onCommit` closure stays
		// attached to `document` forever and can fire on a later click
		// anywhere in the app, silently committing a stale color.
		activeCleanup?.();
		activeCleanup = null;
		const doc = anchor.doc;
		doc.querySelector('.sg-color-popover')?.remove();

		let selected = opts.currentColor;

		const popover = createDiv();
		popover.className = 'sg-color-popover sg-color-popover--v2';

		// Draggable handle — lets the user slide the picker aside to see cards
		const handle = createDiv();
		handle.className = 'sg-color-popover-handle';
		setStaticMarkup(handle,
			'<span class="sg-color-popover-grip"><svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="2.5" cy="3" r="1.2"/><circle cx="7.5" cy="3" r="1.2"/><circle cx="2.5" cy="7" r="1.2"/><circle cx="7.5" cy="7" r="1.2"/><circle cx="2.5" cy="11" r="1.2"/><circle cx="7.5" cy="11" r="1.2"/></svg></span>');
		el('span', 'sg-color-popover-title', handle, t('colorPicker.title'));
		popover.appendChild(handle);

		const host = createDiv();
		popover.appendChild(host);
		new InlineColorPicker(host, {
			currentColor: opts.currentColor,
			palettes: opts.palettes,
			activePaletteId: opts.activePaletteId,
			savedColors: opts.savedColors,
			onSaveColor: opts.onSaveColor,
			onRemoveSaved: opts.onRemoveSaved,
			onCreatePalette: opts.onCreatePalette,
			onChange: (c) => { selected = c; opts.onPreview?.(c); },
		});

		const footer = createDiv();
		footer.className = 'sg-color-popover-footer';
		const cancelBtn = createEl('button');
		cancelBtn.className = 'sg-color-popover-btn';
		cancelBtn.textContent = t('common.cancel');
		const doneBtn = createEl('button');
		doneBtn.className = 'sg-color-popover-btn sg-color-popover-btn--done';
		doneBtn.textContent = t('colorPicker.done');
		footer.appendChild(cancelBtn);
		footer.appendChild(doneBtn);
		popover.appendChild(footer);

		doc.body.appendChild(popover);

		// Position below the anchor, flipping/clamping to stay on screen
		const rect = anchor.getBoundingClientRect();
		const pw = popover.offsetWidth, ph = popover.offsetHeight;
		let top = rect.bottom + 6;
		let left = rect.left;
		if (top + ph > window.innerHeight - 8) top = Math.max(8, rect.top - ph - 6);
		left = Math.min(left, window.innerWidth - pw - 8);
		left = Math.max(8, left);
		popover.style.top = `${top}px`;
		popover.style.left = `${left}px`;

		// Drag the popover by its handle (keeps it on screen)
		let offX = 0, offY = 0;
		handle.addEventListener('pointerdown', (e) => {
			e.preventDefault();
			handle.setPointerCapture(e.pointerId);
			handle.classList.add('sg-color-popover-handle--grab');
			const r = popover.getBoundingClientRect();
			offX = e.clientX - r.left;
			offY = e.clientY - r.top;
			const move = (ev: PointerEvent) => {
				const nl = clamp(ev.clientX - offX, 8, window.innerWidth - popover.offsetWidth - 8);
				const nt = clamp(ev.clientY - offY, 8, window.innerHeight - popover.offsetHeight - 8);
				popover.style.left = `${nl}px`;
				popover.style.top = `${nt}px`;
			};
			const up = () => {
				handle.classList.remove('sg-color-popover-handle--grab');
				handle.removeEventListener('pointermove', move);
				handle.removeEventListener('pointerup', up);
			};
			handle.addEventListener('pointermove', move);
			handle.addEventListener('pointerup', up);
		});

		function cleanup(): void {
			popover.remove();
			doc.removeEventListener('mousedown', onOutside);
			// Idempotent guard: only clear the module-level pointer if it's
			// still ours, so a stray second call can't null out a newer
			// (superseding) instance's cleanup.
			if (activeCleanup === cleanup) activeCleanup = null;
		}
		function commit(): void {
			addRecent(selected);
			opts.onCommit(selected);
			cleanup();
		}
		function onOutside(e: MouseEvent): void {
			if (!popover.contains(e.target as Node) && e.target !== anchor) commit();
		}
		activeCleanup = cleanup;

		cancelBtn.addEventListener('click', () => { opts.onPreview?.(opts.currentColor); cleanup(); });
		doneBtn.addEventListener('click', commit);
		window.setTimeout(() => doc.addEventListener('mousedown', onOutside), 50);
	}
}
