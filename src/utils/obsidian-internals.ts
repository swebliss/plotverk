import type { App, Editor, EventRef, Events, ViewState, Workspace, WorkspaceLeaf } from 'obsidian';
import type { EditorView } from '@codemirror/view';

/**
 * The few places Plotverk reaches past Obsidian's public API, typed in one spot
 * so the rest of the code never needs `any`.
 */

/** Plotverk's own workspace event, fired after its settings are saved. */
export const SETTINGS_CHANGED = 'storygrid:settings-changed';

/** Workspace is an Events object; its custom-event signature takes any name. */
export function onSettingsChanged(workspace: Workspace, callback: () => void): EventRef {
	return (workspace as Events).on(SETTINGS_CHANGED, callback);
}

export function triggerSettingsChanged(workspace: Workspace): void {
	(workspace as Events).trigger(SETTINGS_CHANGED);
}

/** app.commands is not part of the public API. */
export function runCommandById(app: App, id: string): void {
	(app as unknown as { commands?: { executeCommandById(id: string): boolean } }).commands?.executeCommandById(id);
}

/** A leaf's tab header element is not part of the public API. */
export function leafTabHeader(leaf: WorkspaceLeaf | undefined): HTMLElement | undefined {
	return (leaf as unknown as { tabHeaderEl?: HTMLElement } | undefined)?.tabHeaderEl;
}

/** The CodeMirror view behind an Obsidian editor (editor.cm, not public API). */
export function editorView(editor: Editor | undefined): EditorView | undefined {
	return (editor as unknown as { cm?: EditorView } | undefined)?.cm;
}

/** One step of a tab's back/forward history (not public API). */
export interface LeafHistoryState {
	state?: ViewState;
}

interface LeafWithHistory {
	getHistoryState?: () => LeafHistoryState;
	history?: { pushState?: (state: LeafHistoryState) => void };
}

/** What a tab shows now, in the form its back arrow remembers. Undefined when Obsidian doesn't offer it. */
export function leafHistoryState(leaf: WorkspaceLeaf): LeafHistoryState | undefined {
	return (leaf as unknown as LeafWithHistory).getHistoryState?.();
}

/** Let the tab's back arrow return to `state`. Does nothing when Obsidian doesn't offer it. */
export function pushLeafHistory(leaf: WorkspaceLeaf, state: LeafHistoryState): void {
	(leaf as unknown as LeafWithHistory).history?.pushState?.(state);
}
