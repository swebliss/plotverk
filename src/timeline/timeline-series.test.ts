import { initKindRegistry, pickableKinds, placeKinds } from '../entities/entity-kinds';
import { listSharedEntities } from '../entities/entity-manager';
import { SeriesSettings, configureSeriesScope } from '../entities/series-scope';
import { seriesVault, sheet } from '../test/series-vault';
import { GREGORIAN_CALENDAR } from './calendar';
import { collectTimelineData, storyPresent } from './timeline-events';

const born = (name: string, year: number) => sheet('character', name).replace('storygrid-type: character', `storygrid-type: character\nborn: '{"year":${year}}'`);
const files = {
	'Saga/One/One.storygrid': '{}', 'Away/Two/Two.storygrid': '{}', 'Solo/Solo.storygrid': '{}',
	'Saga/Codex/Characters/Erik.md': born('Erik', 900),
	'Saga/One/Codex/Characters/Gary.md': born('Gary', 910),
	'Away/Two/Codex/Characters/Nell.md': born('Nell', 920),
	'Solo/Codex/Characters/Sam.md': born('Sam', 930),
	'Saga/One/Codex/Events/Flood.md': sheet('event', 'Flood'),
	'Away/Two/Codex/Events/Wedding.md': sheet('event', 'Wedding'),
	'Saga/Codex/Places/Settlements/Mill Town.md': sheet('settlement', 'Mill Town'),
	'Saga/One/Codex/Places/Old Mill.md': sheet('location', 'Old Mill'),
};
const series = (isSeriesMode: boolean) => ({ isSeriesMode, seriesRegistry: { s: { name: 'Saga', rootPath: 'Saga' } }, bookRegistry: {
	a: { name: 'One', seriesId: 's', gridPath: 'Saga/One/One.storygrid' }, b: { name: 'Two', seriesId: 's', gridPath: 'Away/Two/Two.storygrid' } } }) as unknown as SeriesSettings;
const { app } = seriesVault(files);
const drawn = (root: string) => { const c = collectTimelineData(app, root); return [...c.dated, ...c.undated].map((e) => e.name.split(' ')[0]).sort().join(' '); };
afterEach(() => configureSeriesScope(() => ({})));

test('a book’s Timeline draws its own events and the births of every character the series shares', () => {
	configureSeriesScope(() => series(true));
	expect(drawn('Saga/One')).toBe('Erik Flood Gary Nell');
	expect(drawn('Away/Two')).toBe('Erik Gary Nell Wedding');
	expect(drawn('Saga')).toBe('Erik Flood Gary Nell');
	expect(drawn('Solo')).toBe('Sam');
});

test('people from outside the book are marked, and never move the story’s present', () => {
	configureSeriesScope(() => series(true));
	const { dated } = collectTimelineData(app, 'Saga/One');
	expect(dated.filter((e) => e.elsewhere).map((e) => e.name)).toEqual(['Erik — born', 'Nell — born']);
	expect(storyPresent(GREGORIAN_CALENDAR, {}, dated)?.date).toEqual({ year: 910 });
});

test('two sheets of one name say which book they are from', () => {
	configureSeriesScope(() => series(true));
	const twins = seriesVault({ ...files, 'Away/Two/Codex/Characters/Gary.md': born('Gary', 1000) });
	const names = collectTimelineData(twins.app, 'Saga/One').dated.map((e) => e.name);
	expect(names).toEqual(expect.arrayContaining(['Gary (One) — born', 'Gary (Two) — born', 'Erik — born']));
});

test('with Series mode off every folder stands alone', () => {
	configureSeriesScope(() => series(false));
	expect(drawn('Saga/One')).toBe('Flood Gary');
	expect(drawn('Away/Two')).toBe('Nell Wedding');
});

test('the place picker finds settlements and old locations, from every book', () => {
	configureSeriesScope(() => series(true));
	const places = (root: string) => placeKinds().flatMap((k) => listSharedEntities(app, root, k)).map((e) => e.name).sort();
	for (const root of ['Saga', 'Saga/One', 'Away/Two']) expect(places(root)).toEqual(['Mill Town', 'Old Mill']);
	expect(places('Solo')).toEqual([]);
});

test('pickers offer all Codex kinds, old ones and the writer’s own, never chapters or setups', () => {
	initKindRegistry([{ ...sampleKind, kind: 'ship' }]);
	const kinds = pickableKinds();
	expect(kinds).toEqual(expect.arrayContaining(['character', 'settlement', 'location', 'system', 'research', 'ship']));
	expect(kinds).not.toContain('scene');
	expect(kinds).not.toContain('setup');
	expect(kinds).not.toContain('event');
	initKindRegistry();
});
const sampleKind = { singular: 'Ship', plural: 'Ships', folder: 'Codex/Ships', icon: 'boat', fallbackIcon: '⛵', fields: [] } as unknown as Parameters<typeof initKindRegistry>[0] extends Array<infer K> | undefined ? K : never;
