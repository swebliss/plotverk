import type { App, TFile } from 'obsidian';
import { parseEntityDocument } from './entity-parse';
import { retitleEntitySheet } from './entity-write';
import { assignRoot } from './entity-index';
import { kindForFile, projectRoots, sameNameInSeries } from './entity-manager';
import { resolveCase } from './sheet-images';

/**
 * True when the name saved in the sheet editor asks for the file to follow:
 * only when the writer changed the name there. A title and file name that
 * already differ (a rename in Obsidian's file list, a clashing name) never
 * send the file back to the title.
 */
export function asksForRename(savedName: string, nameAtOpen: string): boolean {
	return !!sheetFileName(savedName) && savedName.trim() !== nameAtOpen.trim();
}

/** The file name a sheet title gets: the characters a file name cannot hold become `-`. */
export function sheetFileName(name: string): string {
	return name.trim().replace(/[\\/:*?"<>|#^[\]]/g, '-');
}

/** Where a sheet called `name` would live, next to `file`. */
export function sheetPathFor(file: TFile, name: string): string {
	const dir = file.parent?.path ?? '';
	const base = `${sheetFileName(name)}.md`;
	return !dir || dir === '/' ? base : `${dir}/${base}`;
}

/**
 * Whether another file already holds the name `name` next to `file` (ignoring
 * case, as Windows and macOS do), or, for a book in a series, another sheet of
 * the same kind anywhere in the series' shared Codex. The sheet's own file never counts, so a
 * capitals-only rename is allowed.
 */
export function sheetNameTaken(app: App, file: TFile, name: string): boolean {
	const target = resolveCase(app, sheetPathFor(file, name));
	if (target.toLowerCase() !== file.path.toLowerCase() && !!app.vault.getAbstractFileByPath(target)) return true;
	const wanted = sheetFileName(name);
	// A new spelling of the sheet's own name takes nothing from anyone.
	if (wanted.toLowerCase() === file.basename.toLowerCase()) return false;
	const root = assignRoot(file.path, projectRoots(app));
	const kind = kindForFile(app, file);
	if (root === null || kind === null) return false;
	return sameNameInSeries(app, root, kind, wanted).some((f) => f.path !== file.path);
}

/**
 * Rename a sheet: title and file together, or neither. A name another sheet
 * already has changes nothing and returns 'taken'. If the file rename fails
 * after the title changed, the title is put back before the error goes on.
 */
export async function renameEntitySheet(app: App, file: TFile, name: string): Promise<'renamed' | 'taken'> {
	if (sheetNameTaken(app, file, name)) return 'taken';
	const newPath = sheetPathFor(file, name);
	const before = await app.vault.read(file);
	const hadTitle = /^#[ \t]+\S/m.test(before);
	const oldTitle = parseEntityDocument(before, file.basename).name;
	await retitleEntitySheet(app, file, name);
	if (newPath === file.path) return 'renamed';
	try {
		await app.fileManager.renameFile(file, newPath);
	} catch (err) {
		// The file did move (a later step failed): the new title is right, keep it.
		if (file.path === newPath) return 'renamed';
		// Put the old title back, unless the sheet had none to begin with.
		if (hadTitle) {
			try { await retitleEntitySheet(app, file, oldTitle); } catch { /* the rename error below is what the writer needs */ }
		}
		throw err;
	}
	return 'renamed';
}
