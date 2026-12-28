import { App } from 'obsidian';
import { entityFolderPath, ensureFolderPath } from '../entities/entity-manager';

/**
 * Where a new story's grid file goes: `{parentFolder}/{safeName}/{safeName}.storygrid`,
 * with characters a file name can't hold swapped for "-". `safeName` is also the
 * project name to hand buildProjectStructure, so the grid sits in the root of the
 * folders it builds.
 */
export function newProjectGridLocation(name: string, parentFolder: string): { safeName: string; gridFilePath: string } {
	const safeName = name.trim().replace(/[\\/:*?"<>|]/g, '-');
	const gridFolderPath = parentFolder ? `${parentFolder}/${safeName}` : safeName;
	return { safeName, gridFilePath: `${gridFolderPath}/${safeName}.storygrid` };
}

/**
 * Create the standard project folder structure for a new story:
 * {projectName}/
 *   ├── {projectName}.storygrid   (the plot grid itself — lives in the root,
 *   │                              which is how every view finds the project)
 *   ├── Scenes/            (the manuscript)
 *   └── Codex/             (worldbuilding reference)
 *        ├── Characters/
 *        └── Places/
 *
 * No "Plot Grid" sub-folder: the grid file never went there, so it only ever
 * sat empty.
 *
 * A book in a series shares the series' Codex: pass the series folder as
 * `codexHome`, and the Codex folders are made there, never in the book.
 */
export async function buildProjectStructure(
	app: App,
	rootPath: string,
	projectName: string,
	codexHome?: string
): Promise<{ charactersPath: string; scenesPath: string; locationsPath: string }> {
	const projectFolder = rootPath ? `${rootPath}/${projectName}` : projectName;

	const scenesPath = entityFolderPath(projectFolder, 'scene');
	const charactersPath = entityFolderPath(codexHome ?? projectFolder, 'character');
	const locationsPath = entityFolderPath(codexHome ?? projectFolder, 'location');

	// The folder new stories go in ("Plotverk" by default, or e.g. "Writing/Stories")
	// may not exist yet: every missing folder above is made too.
	await ensureFolderPath(app, scenesPath);
	await ensureFolderPath(app, charactersPath);
	await ensureFolderPath(app, locationsPath);

	return { charactersPath, scenesPath, locationsPath };
}
