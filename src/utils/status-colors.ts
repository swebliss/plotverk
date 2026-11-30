/**
 * Pure status-colour upgrade — no Obsidian imports, fully unit-testable.
 *
 * Every save writes all six status colours into data.json, even the ones the
 * writer never touched, so a new shipped palette can't reach anyone through
 * the defaults alone. On load, a colour that still equals the OLD shipped
 * default is swapped for the new one; any colour the writer picked is kept.
 */
import type { CardStatus } from '../grid-data';

/** The status colours Plotverk shipped before the 2026-11-29 palette. */
export const PREVIOUS_DEFAULT_STATUS_COLORS: Readonly<Record<CardStatus, string>> = {
	idea: '#a0a0a0',
	outline: '#6db8e8',
	draft: '#e8a020',
	written: '#9b59b6',
	revised: '#e87820',
	final: '#2ea85c',
};

/**
 * Replaces, in place, each status colour that still equals the previous
 * shipped default with the current default. Returns true when anything changed.
 */
export function upgradeStatusColors(
	colors: Record<CardStatus, string>,
	currentDefaults: Readonly<Record<CardStatus, string>>,
): boolean {
	let changed = false;
	for (const status of Object.keys(PREVIOUS_DEFAULT_STATUS_COLORS) as CardStatus[]) {
		const saved = colors[status];
		if (typeof saved === 'string'
			&& saved.trim().toLowerCase() === PREVIOUS_DEFAULT_STATUS_COLORS[status]
			&& currentDefaults[status]) {
			colors[status] = currentDefaults[status];
			changed = true;
		}
	}
	return changed;
}
