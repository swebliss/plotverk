import { countWords as countProse } from './stats';
import { countWords as countCompiled } from './compile';

/** Both counters clean text their own way; the rule for Chinese and Japanese is shared. */
const COUNTERS: [string, (text: string) => number][] = [
	['stats', countProse],
	['compile', countCompiled],
];

/** The two counters exactly as they were before Chinese was counted, to prove other text is untouched. */
const oldProse = (text: string): number => text
	.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
	.replace(/(^|\s)\^pv-[a-z0-9]{6}(?![A-Za-z0-9-])/g, ' ')
	.replace(/!\[\[[^\]]*\]\]/g, ' ')
	.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
	.replace(/\[\[([^\]]+)\]\]/g, '$1')
	.replace(/`[^`]*`/g, ' ')
	.replace(/[#>*_=~]/g, ' ')
	.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const oldCompiled = (text: string): number => text
	.replace(/(^|\s)\^pv-[a-z0-9]{6}(?![A-Za-z0-9-])/g, ' ')
	.replace(/[#*_>`[\]|]+/g, ' ')
	.split(/\s+/).filter((w) => /[^\s\-—–.,!?:;'"()]/.test(w)).length;

describe.each(COUNTERS)('Chinese and Japanese in the %s counter', (_name, count) => {
	test('each Chinese character counts as one, punctuation as none', () => {
		expect(count('她打开那扇旧门')).toBe(7);
		expect(count('她打开那扇旧门，静静地听着。')).toBe(12);
		expect(count('“你来了？”她问——声音很轻……')).toBe(9);
		expect(count('《红楼梦》')).toBe(3);
		expect(count('她走了。\n\n“回来！”\n\n　　没有人回答。')).toBe(10);
	});

	test('markdown and setup tags add nothing', () => {
		expect(count('## 第一章\n\n她**走**了。 ^pv-k3f9a2')).toBe(6);
	});

	test('Latin words and numbers inside Chinese count as words', () => {
		expect(count('iPhone手机')).toBe(3);
		expect(count('她说 “Hello world”，然后走了。')).toBe(8);
		expect(count('2026年')).toBe(2);
		expect(count("Mara's 猫 ran.")).toBe(3);
	});

	test('Japanese counts per character, the long mark and repeat mark included', () => {
		expect(count('彼女はドアを開けた。')).toBe(9);
		expect(count('コーヒー')).toBe(4);
		expect(count('人々')).toBe(2);
	});

	test('rare characters outside the basic range count once', () => {
		expect(count('𠮷野')).toBe(2);
	});

	test('a long line of dashes is quick', () => {
		const start = Date.now();
		count('-'.repeat(200000) + '她');
		expect(Date.now() - start).toBeLessThan(1000);
	});
});

describe('text without Chinese or Japanese keeps its old number', () => {
	const SAMPLES = [
		"She didn't stop — not once — until the half-open door swung shut.",
		'“Wait…” he said. … “No!” 3,000 men; 7:45 a.m. – then nothing.',
		'¿Dónde está la niña? —preguntó él—. ¡Aquí!',
		'« Où est-elle ? » demanda-t-il. L’hiver arrivait, déjà.',
		'그녀는 문을 열었다. 아무도 없었다.',
		'Она открыла дверь.',
		'---\ntitle: "x"\n---\n# One\n\n![[a.png]] See [[Mara Venn|Mara]] & `code` 🙂 * * *',
		'',
	];
	test.each(SAMPLES)('%j', (text) => {
		expect(countProse(text)).toBe(oldProse(text));
		expect(countCompiled(text)).toBe(oldCompiled(text));
	});
});
