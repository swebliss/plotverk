import { EntityFieldSpec, EntityKind, getKindSpec } from './entity-kinds';
import { builtInFrontmatterValue, parseSchema } from './entity-parse';
import { FieldType, PLOTVERK_INTERNAL_KEYS, parseStoryDateJson, slugForLabel } from './field-types';

/**
 * The Codex Table view's logic, kept free of Obsidian so it can be tested:
 * which columns a kind offers, the usual columns, what each cell shows and how
 * a column sorts. The view (codex-view.ts) only draws what this decides.
 *
 * Column ids:
 *  - `b:<Label>` one of the kind's own fields (Role, Age…). A field the writer
 *    renamed (Role → Papel) still fills the Role column.
 *  - `o:<label in lower case>` a field of the writer's own (Quirks).
 *  - `scenes` the character's appearance count on the Plot Grid.
 */

export const SCENES_COLUMN = 'scenes';

/** One-line field types: these can be a column. Long text boxes, lists, tables, pictures and charts cannot. */
const SHORT_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
	'text', 'tags', 'number', 'slider', 'select', 'checkbox', 'date', 'color', 'storydate',
]);
/** Types that sort as numbers. */
const NUMBER_TYPES: ReadonlySet<FieldType> = new Set<FieldType>(['number', 'slider', 'storydate']);
/** Built-in fields that are numbers written as text. */
const NUMBER_LABELS = new Set(['Age']);
/** The name box's own fields: the name is always the first column already. */
const NAME_LABELS = new Set(['Full Name', 'Name', 'Title', 'Topic']);
/** Frontmatter that is never one of the writer's fields. */
const NOT_FIELDS = new Set(['tags', 'cssclass', 'cssclasses', 'aliases', 'position', ...PLOTVERK_INTERNAL_KEYS]);

/** Usual columns for characters (the approved sketch). */
const CHARACTER_DEFAULT = ['b:Role', 'b:Age', 'b:Gender', 'b:Want', 'b:Need', SCENES_COLUMN];
/** How many short fields other kinds show at first. */
const DEFAULT_COUNT = 5;

export interface TableColumn {
	id: string;
	/** The name on the column head: the writer's own name for a renamed field. */
	label: string;
	numeric: boolean;
}

/**
 * One group in the Columns window. `section` groups carry the sheet's own
 * section heading; the view names `more` (other built-in fields), `own` (the
 * writer's fields) and `story` (Scenes, when the kind has no Story section).
 */
export interface TableColumnGroup {
	type: 'section' | 'more' | 'own' | 'story';
	title: string;
	columns: TableColumn[];
}

/** What the table needs to know about one sheet. */
export interface TableSheet {
	/** Obsidian's parsed frontmatter. */
	frontmatter: Record<string, unknown> | null | undefined;
	/** The sheet's `## Heading` texts: a field with its own heading is a long text box, not a column. */
	headings?: readonly string[];
}

/** One field found on a sheet. */
interface SheetField {
	label: string;
	type: FieldType | null;
	/** The kind's field this one stands for (renamed), if any. */
	builtIn?: string;
	key: string;
}

function prettifyKey(key: string): string {
	return key.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function hasValue(raw: unknown): boolean {
	if (raw === undefined || raw === null) return false;
	if (typeof raw === 'string') return raw.trim() !== '';
	if (Array.isArray(raw)) return raw.some((x) => String(x ?? '').trim() !== '');
	return typeof raw === 'number' || typeof raw === 'boolean';
}

/** Every field the kind itself knows (template, presets, extra sets, clean slate, suggestions), first one per label. */
function kindFieldSpecs(kind: EntityKind): EntityFieldSpec[] {
	const spec = getKindSpec(kind);
	const seen = new Set<string>();
	return [
		...spec.defaultFields,
		...(spec.presets ?? []).flatMap((p) => p.fields),
		...(spec.extraFieldSets ?? []).flat(),
		...(spec.cleanSlateFields ?? []),
		...(spec.suggestedFields ?? []),
	].filter((d) => {
		if (seen.has(d.label)) return false;
		seen.add(d.label);
		return true;
	});
}

/** One line of words: not a date, not yes/no, not a bare number (those would be Obsidian properties, not text fields). */
function isPlainTextValue(raw: string): boolean {
	const v = raw.trim();
	if (!v || v.includes('\n')) return false;
	if (/^\d{4}-\d{2}-\d{2}/.test(v)) return false;
	if (/^(true|false|yes|no)$/i.test(v)) return false;
	return !/^[-+]?\d+(\.\d+)?$/.test(v);
}

/** The fields one sheet holds a value for, read from its frontmatter alone. */
function sheetFieldsOf(kind: EntityKind, sheet: TableSheet): SheetField[] {
	const fm = sheet.frontmatter;
	if (!fm) return [];
	const kindByKey = new Map(kindFieldSpecs(kind).map((d) => [slugForLabel(d.label), d]));
	const rawSchema = fm['storygrid-schema'];
	const schema = parseSchema(typeof rawSchema === 'string' ? rawSchema : undefined);
	// A long text box is its own `## Heading`: matched by the key it was written under.
	const headingKeys = new Set((sheet.headings ?? []).map((h) => slugForLabel(h.trim())));
	const out: SheetField[] = [];
	for (const [key, raw] of Object.entries(fm)) {
		if (NOT_FIELDS.has(key) || key.startsWith('storygrid-') || !hasValue(raw)) continue;
		const entry = schema.byKey.get(key);
		if (entry) {
			out.push({ label: entry.label, type: entry.type, key, ...(entry.builtIn ? { builtIn: entry.builtIn } : {}) });
			continue;
		}
		const own = kindByKey.get(key);
		if (own) {
			out.push({ label: own.label, type: own.type, key });
			continue;
		}
		// A plain text field of the writer's own. Plotverk's own number, yes/no,
		// date and tag fields always carry a schema entry, so without one only a
		// one-line text value can be a Plotverk field: Obsidian properties such
		// as `publish: true` or `created: 2024-01-01` stay out. A hashed key
		// (`field-…`, a label in another script or a reserved word) cannot give
		// its name back, so it is left out rather than shown as a code.
		if (typeof raw !== 'string' || !isPlainTextValue(raw)) continue;
		if (key.startsWith('field-')) continue;
		const label = prettifyKey(key);
		if (slugForLabel(label) !== key) continue;
		if (headingKeys.has(key)) continue;
		out.push({ label, type: null, key });
	}
	return out;
}

function isShort(type: FieldType | null): boolean {
	return type === null || SHORT_TYPES.has(type);
}

/**
 * The columns a kind offers in the Columns window, grouped by the sheet's own
 * section headings. The kind's template fields are always there; its other
 * fields (suggestions, presets) and the writer's own fields only when a sheet
 * holds one. Names and long text boxes are never columns.
 */
export function tableColumnGroups(kind: EntityKind, sheets: readonly TableSheet[]): TableColumnGroup[] {
	const spec = getKindSpec(kind);
	const specs = kindFieldSpecs(kind);
	const specByLabel = new Map(specs.map((d) => [d.label, d]));
	const isColumnSpec = (d: EntityFieldSpec | undefined): d is EntityFieldSpec =>
		!!d && SHORT_TYPES.has(d.type) && !NAME_LABELS.has(d.label);

	// What the sheets hold: built-ins in use (and what writers call them), own fields.
	const usedBuiltIns = new Set<string>();
	const namesFor = new Map<string, Map<string, number>>();
	const ownFields = new Map<string, { label: string; numeric: boolean }>();
	for (const sheet of sheets) {
		for (const field of sheetFieldsOf(kind, sheet)) {
			const builtIn = field.builtIn ?? (specByLabel.has(field.label) ? field.label : null);
			if (builtIn) {
				usedBuiltIns.add(builtIn);
				const names = namesFor.get(builtIn) ?? new Map<string, number>();
				names.set(field.label, (names.get(field.label) ?? 0) + 1);
				namesFor.set(builtIn, names);
				continue;
			}
			if (!isShort(field.type)) continue;
			const id = `o:${field.label.toLowerCase()}`;
			if (!ownFields.has(id)) ownFields.set(id, { label: field.label, numeric: !!field.type && NUMBER_TYPES.has(field.type) });
		}
	}

	/** The name most sheets use for a built-in field; the built-in name on a tie. */
	const labelFor = (builtIn: string): string => {
		const names = namesFor.get(builtIn);
		if (!names) return builtIn;
		let best = builtIn;
		let bestCount = names.get(builtIn) ?? 0;
		for (const [name, count] of names) {
			if (count > bestCount) { best = name; bestCount = count; }
		}
		return best;
	};
	const builtInColumn = (d: EntityFieldSpec): TableColumn => ({
		id: `b:${d.label}`,
		label: labelFor(d.label),
		numeric: NUMBER_TYPES.has(d.type) || NUMBER_LABELS.has(d.label),
	});
	const scenes: TableColumn = { id: SCENES_COLUMN, label: 'Scenes', numeric: true };
	const withScenes = kind === 'character';

	const groups: TableColumnGroup[] = [];
	const placed = new Set<string>();
	const defaultLabels = new Set(spec.defaultFields.map((d) => d.label));
	let scenesPlaced = false;
	for (const section of spec.sections ?? []) {
		const columns = section.fields
			.map((label) => specByLabel.get(label))
			.filter(isColumnSpec)
			.filter((d) => !placed.has(d.label) && (defaultLabels.has(d.label) || usedBuiltIns.has(d.label)))
			.map((d) => { placed.add(d.label); return builtInColumn(d); });
		if (withScenes && section.title === 'Story') { columns.push(scenes); scenesPlaced = true; }
		if (columns.length > 0) groups.push({ type: 'section', title: section.title, columns });
	}

	// Template fields no section names, then other built-ins a sheet uses.
	const more = specs
		.filter(isColumnSpec)
		.filter((d) => !placed.has(d.label) && (defaultLabels.has(d.label) || usedBuiltIns.has(d.label)))
		.map(builtInColumn);
	if (more.length > 0) groups.push({ type: 'more', title: '', columns: more });

	if (withScenes && !scenesPlaced) groups.push({ type: 'story', title: '', columns: [scenes] });

	const own = [...ownFields.entries()].map(([id, f]) => ({ id, label: f.label, numeric: f.numeric }));
	if (own.length > 0) groups.push({ type: 'own', title: '', columns: own });
	return groups;
}

/** All columns of the groups, in window order. */
export function allColumns(groups: readonly TableColumnGroup[]): TableColumn[] {
	return groups.flatMap((g) => g.columns);
}

/** The usual columns: the approved set for characters; the first few short fields for other kinds. */
export function defaultTableColumns(kind: EntityKind, groups: readonly TableColumnGroup[]): string[] {
	const available = new Set(allColumns(groups).map((c) => c.id));
	if (kind === 'character') return CHARACTER_DEFAULT.filter((id) => available.has(id));
	return allColumns(groups.filter((g) => g.type !== 'own'))
		.filter((c) => c.id !== SCENES_COLUMN)
		.slice(0, DEFAULT_COUNT)
		.map((c) => c.id);
}

/**
 * The columns to show, in order: the writer's saved choice for this kind
 * (columns that no longer exist dropped), or the usual ones when nothing is saved.
 */
export function shownColumns(kind: EntityKind, groups: readonly TableColumnGroup[], saved: readonly string[] | undefined): TableColumn[] {
	const byId = new Map(allColumns(groups).map((c) => [c.id, c]));
	// A saved choice none of whose columns exist (any more) falls back to the usual ones.
	const usable = saved && (saved.length === 0 || saved.some((id) => byId.has(id))) ? saved : undefined;
	const ids = usable ?? defaultTableColumns(kind, groups);
	const out: TableColumn[] = [];
	for (const id of ids) {
		const col = byId.get(id);
		if (col && !out.includes(col)) out.push(col);
	}
	return out;
}

/** Display text for a raw frontmatter value: one line, links as their words. */
export function formatCell(raw: unknown, words: { yes: string; no: string } = { yes: 'Yes', no: 'No' }): string {
	if (raw === undefined || raw === null) return '';
	if (typeof raw === 'boolean') return raw ? words.yes : words.no;
	if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : '';
	if (Array.isArray(raw)) return raw.map((x) => formatCell(x, words)).filter(Boolean).join(', ');
	if (typeof raw !== 'string') return '';
	const date = raw.trim().startsWith('{') ? parseStoryDateJson(raw) : null;
	if (date) {
		const parts = [String(date.year), date.month != null ? String(date.month) : '', date.day != null ? String(date.day) : ''].filter(Boolean);
		return `${date.era ? date.era + ' ' : ''}${parts.join('-')}`;
	}
	return raw
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
		.replace(/\[\[([^\]]+)\]\]/g, '$1')
		.replace(/\s*\n\s*/g, ' ')
		.trim();
}

/**
 * The raw value of a column on one sheet. Built-in columns find a renamed
 * field too (issue 4); a writer's own column finds the field by its name,
 * capitals aside. Scenes is not a frontmatter value: the view counts it.
 */
export function cellRaw(column: TableColumn, frontmatter: Record<string, unknown> | null | undefined): unknown {
	if (!frontmatter) return undefined;
	if (column.id.startsWith('b:')) return builtInFrontmatterValue(frontmatter, column.id.slice(2));
	if (!column.id.startsWith('o:')) return undefined;
	const want = column.id.slice(2);
	const rawSchema = frontmatter['storygrid-schema'];
	const schema = parseSchema(typeof rawSchema === 'string' ? rawSchema : undefined);
	for (const [key, entry] of schema.byKey) {
		// A renamed built-in field ("Job", renamed from Role) fills the Role column, never an own "Job" column.
		if (entry.builtIn) continue;
		if (entry.label.toLowerCase() === want && hasValue(frontmatter[key])) return frontmatter[key];
	}
	for (const [key, raw] of Object.entries(frontmatter)) {
		if (NOT_FIELDS.has(key) || schema.byKey.has(key)) continue;
		if (prettifyKey(key).toLowerCase() === want && hasValue(raw)) return raw;
	}
	return undefined;
}

export type SortDir = 1 | -1;
export interface TableSort { id: string | null; dir: SortDir }

/** Click a column name: A–Z (or smallest first) → reverse → the usual order. */
export function cycleSort(current: TableSort, id: string): TableSort {
	if (current.id !== id) return { id, dir: 1 };
	if (current.dir === 1) return { id, dir: -1 };
	return { id: null, dir: 1 };
}

/** The number a cell sorts by: the first number in it ("about 40" → 40), or null. */
export function sortNumber(text: string): number | null {
	// "1,200" is twelve hundred; "1,5" is one and a half. A minus counts only
	// as a sign at the start or after a space ("mid-40s" is 40, "-3" is -3).
	const m = text.match(/(-?)(\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:[.,]\d+)?)/);
	if (!m || m.index === undefined) return null;
	const digits = /^\d{1,3}(,\d{3})+$/.test(m[2]) ? m[2].replace(/,/g, '') : m[2].replace(',', '.');
	const negative = m[1] === '-' && (m.index === 0 || /\s/.test(text[m.index - 1]));
	return Number(digits) * (negative ? -1 : 1);
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * Sort rows by one column. Blanks always go last, whichever way; in a number
 * column, cells with no number come after the numbered ones. Rows that tie
 * keep their usual order.
 */
export function sortRows<T>(rows: readonly T[], textOf: (row: T) => string, numeric: boolean, dir: SortDir): T[] {
	const keyed = rows.map((row, index) => {
		const text = textOf(row).trim();
		return { row, index, text, num: numeric && text ? sortNumber(text) : null };
	});
	const rank = (k: { text: string; num: number | null }) => (!k.text ? 2 : numeric && k.num === null ? 1 : 0);
	keyed.sort((a, b) => {
		const ra = rank(a);
		const rb = rank(b);
		if (ra !== rb) return ra - rb;
		if (ra === 2) return a.index - b.index;
		let c = ra === 0 && numeric ? (a.num as number) - (b.num as number) : collator.compare(a.text, b.text);
		if (c === 0 && ra === 0 && numeric) c = collator.compare(a.text, b.text);
		return c !== 0 ? c * dir : a.index - b.index;
	});
	return keyed.map((k) => k.row);
}

/** Show or hide a column; a newly shown column goes last. */
export function toggleColumn(ids: readonly string[], id: string): string[] {
	return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Move a column to where another one is (shown if it was hidden). */
export function moveColumnTo(ids: readonly string[], id: string, targetId: string): string[] {
	if (id === targetId) return [...ids];
	const without = ids.filter((x) => x !== id);
	const at = without.indexOf(targetId);
	if (at < 0) return [...ids];
	const from = ids.indexOf(id);
	const to = ids.indexOf(targetId);
	// Dragged down: lands after the target; dragged up (or newly shown): before it.
	without.splice(from >= 0 && from < to ? at + 1 : at, 0, id);
	return without;
}

/** Move a shown column one place earlier (-1) or later (+1). */
export function moveColumnBy(ids: readonly string[], id: string, delta: -1 | 1): string[] {
	const i = ids.indexOf(id);
	const j = i + delta;
	if (i < 0 || j < 0 || j >= ids.length) return [...ids];
	const out = [...ids];
	[out[i], out[j]] = [out[j], out[i]];
	return out;
}

/** Narrowest a column can be dragged or fitted to (px). */
export const MIN_COLUMN_WIDTH = 56;
/** Widest a dragged column can be (px). */
export const MAX_COLUMN_WIDTH = 640;

/** Keep a width the writer drags within sensible limits, in whole pixels. */
export function clampColumnWidth(width: number): number {
	if (!Number.isFinite(width)) return MIN_COLUMN_WIDTH;
	return Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, width)));
}

/**
 * The width that fits a column: its widest cell or its title, whichever is
 * wider, plus the cell's own padding, never under the minimum or over `max`
 * (longer words end in "…", the full text shows on hover).
 */
export function fitColumnWidth(cellWidths: readonly number[], titleWidth: number, padding: number, max: number): number {
	const widest = cellWidths.reduce((m, w) => (w > m ? w : m), 0);
	const fit = Math.ceil(Math.max(widest, titleWidth) + padding);
	return Math.max(MIN_COLUMN_WIDTH, Math.min(max, fit));
}

/** The grid tracks for the given column widths: fixed columns, then a filler that takes any room left. */
export function columnTracks(widths: readonly number[]): string {
	return [...widths.map((w) => `${w}px`), 'minmax(0, 1fr)'].join(' ');
}
