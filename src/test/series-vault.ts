import { App, TAbstractFile, TFile, TFolder } from 'obsidian';
import { FakeVault } from './fake-vault';

/**
 * Jest only: a small app over the in-memory vault that behaves like Obsidian
 * where a shared series Codex matters — frontmatter in the metadata cache,
 * `[[Name]]` resolved to the sheet nearest the note, links rewritten when a
 * file moves, `parent` on every file, and vault events for what changed.
 */
export interface SeriesVault {
	app: App;
	vault: FakeVault;
	file: (path: string) => TFile;
	text: (path: string) => string;
	/** Fails the next renames onto a path for which this returns true. */
	failRename: { when: ((to: string) => boolean) | null };
	/** Called after every rename, as Obsidian's 'rename' event. */
	onRename: Array<(file: TAbstractFile, oldPath: string) => void>;
	/** "Automatically update internal links" in Obsidian's settings. */
	config: { alwaysUpdateLinks: boolean };
}

function frontmatterOf(text: string): Record<string, unknown> | undefined {
	const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
	if (block === undefined) return undefined;
	const out: Record<string, unknown> = {};
	let key = '';
	for (const line of block.split(/\r?\n/)) {
		const item = line.match(/^\s+-\s+(.*)$/);
		if (item && key) {
			if (!Array.isArray(out[key])) out[key] = [];
			(out[key] as unknown[]).push(unquote(item[1]));
			continue;
		}
		const m = line.match(/^([^\s:][^:]*):\s*(.*)$/);
		if (!m) continue;
		key = m[1];
		const list = m[2].match(/^\[([^[\]]*)\]$/);
		out[key] = list ? list[1].split(',').map((x) => unquote(x.trim())).filter(Boolean) : unquote(m[2]);
	}
	return out;
}

const unquote = (s: string): string => s.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');

export function seriesVault(source: Record<string, string> | FakeVault): SeriesVault {
	const vault = source instanceof FakeVault ? source : new FakeVault();
	if (!(source instanceof FakeVault)) for (const [p, c] of Object.entries(source)) vault.seed(p, c);
	const inner = vault as unknown as {
		fileNode(p: string): TFile; folderNode(p: string): TFolder; nodes: Map<string, TFile>;
	} & Record<string, unknown>;
	const parentPath = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
	// Every file knows its folder, as in Obsidian.
	const plainNode = inner.fileNode.bind(vault);
	inner.fileNode = (p: string) => {
		const f = plainNode(p);
		const folder = new TFolder();
		folder.path = parentPath(p);
		f.parent = folder;
		return f;
	};
	inner.process = async (file: TFile, fn: (c: string) => string) => {
		const before = await vault.read(file);
		const next = fn(before);
		if (next !== before) await vault.modify(file, next);
		return next;
	};
	inner.createBinary = async (path: string) => vault.create(path, `<image ${path}>`);
	const config = { alwaysUpdateLinks: true };
	inner.getConfig = (key: string) => (key === 'alwaysUpdateLinks' ? config.alwaysUpdateLinks : undefined);

	const resolve = (link: string, from: string): TFile | null => {
		const clean = link.split('|')[0].split('#')[0].trim();
		const direct = vault.getAbstractFileByPath(clean) ?? vault.getAbstractFileByPath(`${clean}.md`);
		if (direct instanceof TFile) return direct;
		const wanted = [clean.toLowerCase(), `${clean.toLowerCase()}.md`];
		const hits = vault.getFiles().filter((f) => wanted.some((w) => f.path.toLowerCase() === w || f.path.toLowerCase().endsWith(`/${w}`)));
		const near = hits.filter((f) => parentPath(f.path) === parentPath(from));
		return near[0] ?? hits.sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))[0] ?? null;
	};
	const linksIn = (text: string) => [...text.matchAll(/!?\[\[([^\]]+)\]\]/g)].map((m) => m[1]);

	const failRename: SeriesVault['failRename'] = { when: null };
	const onRename: SeriesVault['onRename'] = [];
	const fileManager = {
		renameFile: async (item: TFile | TFolder, newPath: string) => {
			if (failRename.when?.(newPath)) throw new Error('The file is in use');
			const from = item.path;
			// A file, or everything inside a folder: Obsidian follows links to all of them.
			const movedTo = (p: string) => (p === from ? newPath : p.startsWith(`${from}/`) ? newPath + p.slice(from.length) : null);
			// Which links reach this file now (Obsidian rewrites exactly those that would stop doing so).
			const reach: Array<{ note: string; link: string; to: string }> = [];
			if (config.alwaysUpdateLinks) {
				for (const [note, text] of vault.files) {
					if (note.endsWith('.md')) for (const link of linksIn(text)) {
						const to = movedTo(resolve(link, note)?.path ?? '');
						if (to !== null) reach.push({ note, link, to });
					}
				}
			}
			await vault.rename(item, newPath);
			item.path = newPath;
			item.name = newPath.split('/').pop() ?? newPath;
			if (item instanceof TFile) {
				item.basename = item.name.replace(/\.[^.]*$/, '');
				inner.nodes.set(newPath, item);
			}
			for (const { note, link, to } of reach) {
				const at = movedTo(note) ?? note;
				if (resolve(link, at)?.path === to) continue;
				const shown = link.includes('|') ? link.slice(link.indexOf('|')) : '';
				const target = link.split('|')[0].endsWith('.md') || !to.endsWith('.md') ? to : to.replace(/\.md$/, '');
				vault.files.set(at, vault.files.get(at)!.split(`[[${link}]]`).join(`[[${target}${shown}]]`));
			}
			for (const cb of onRename) cb(item, from);
		},
		trashFile: (file: TFile | TFolder) => vault.trash(file as TFile, true),
		processFrontMatter: async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
			const text = await vault.read(file);
			const fm = frontmatterOf(text) ?? {};
			const before = { ...fm };
			fn(fm);
			let block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
			for (const key of new Set([...Object.keys(before), ...Object.keys(fm)])) {
				if (JSON.stringify(before[key]) === JSON.stringify(fm[key])) continue;
				const kept = block.split('\n').filter((l) => !l.startsWith(`${key}:`));
				if (key in fm) kept.push(`${key}: ${typeof fm[key] === 'string' ? JSON.stringify(fm[key]) : JSON.stringify(fm[key])}`);
				block = kept.join('\n');
			}
			const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
			await vault.modify(file, `---\n${block}\n---\n${body}`);
		},
	};
	const metadataCache = {
		getFileCache: (file: TFile) => {
			const text = vault.files.get(file.path);
			if (text === undefined) return null;
			const embeds = [...text.matchAll(/!\[\[([^\]]+)\]\]/g)].map((m) => ({ link: m[1].split('|')[0] }));
			return { frontmatter: frontmatterOf(text), embeds, links: linksIn(text).map((l) => ({ link: l.split('|')[0] })) };
		},
		getFirstLinkpathDest: resolve,
		get resolvedLinks() {
			const out: Record<string, Record<string, number>> = {};
			for (const [note, text] of vault.files) {
				if (!note.endsWith('.md')) continue;
				const targets: Record<string, number> = (out[note] = {});
				for (const link of linksIn(text)) {
					const dest = resolve(link, note);
					if (dest) targets[dest.path] = (targets[dest.path] ?? 0) + 1;
				}
			}
			return out;
		},
	};
	const app = { vault, fileManager, metadataCache, workspace: { getLeavesOfType: () => [], iterateAllLeaves: () => {} } } as unknown as App;
	const file = (p: string): TFile => {
		const f = vault.getAbstractFileByPath(p);
		if (!(f instanceof TFile)) throw new Error(`missing ${p}`);
		return f;
	};
	return { app, vault, file, text: (p) => vault.files.get(p) ?? '', failRename, onRename, config };
}

/** A sheet as Plotverk writes it, small. */
export function sheet(kind: string, name: string, opts: { id?: string; aliases?: string[]; body?: string } = {}): string {
	return `---\nstorygrid-type: ${kind}\nstorygrid-id: ${opts.id ?? `ent_${name.toLowerCase().replace(/\W/g, '')}`}\n`
		+ (opts.aliases ? `aliases: [${opts.aliases.join(', ')}]\n` : '')
		+ `---\n# ${name}\n\n${opts.body ?? ''}`;
}
