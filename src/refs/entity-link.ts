import { App, TFile } from 'obsidian';
import { assignRoot } from '../entities/entity-index';
import { kindInProject, projectRoots } from '../entities/entity-manager';
import { codexScopeAround, liveSeriesSettings, staysWithBook } from '../entities/series-scope';
import { buildEntityWikilink, buildWikilinkString } from './references';

/** A Codex sheet or an event: relationships and participants in there are read by plain name. */
export function linksByNameOnly(app: App, notePath: string): boolean {
	const file = app.vault.getAbstractFileByPath(notePath);
	const typed: unknown = file instanceof TFile ? app.metadataCache.getFileCache(file)?.frontmatter?.['storygrid-type'] : null;
	const kind = typed || (file instanceof TFile ? kindInProject(app, file) : null);
	return typeof kind === 'string' && kind !== '' && (kind === 'event' || !staysWithBook(kind));
}

/**
 * The link that goes into the text for ONE Codex sheet. Normally the plain
 * name. In a book of a series, when that name would open another sheet from
 * here (two of them share it), the link carries the sheet's folder too, and
 * still reads as the plain name.
 */
export function linkToEntry(app: App, notePath: string, display: string | undefined, sourcePath: string): string {
	const bare = notePath.replace(/\.md$/, '');
	const name = bare.split('/').pop() ?? bare;
	const plain = buildEntityWikilink(notePath, display);
	const opens = app.metadataCache.getFirstLinkpathDest(name, sourcePath);
	if (!opens || opens.path === notePath || linksByNameOnly(app, sourcePath)) return plain;
	const roots = projectRoots(app);
	const root = assignRoot(sourcePath, roots);
	if (root === null || codexScopeAround(root, roots, liveSeriesSettings()).seriesId === null) return plain;
	return buildWikilinkString(bare, display || name);
}
