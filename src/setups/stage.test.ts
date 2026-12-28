import { seriesChapter } from './book-order';
import { chapterWord, planLine, stageLine } from './stage';

describe('chapter words', () => {
	it('say "Chapter" on big surfaces and "Ch." on small ones', () => {
		expect(chapterWord(3)).toBe('Chapter 3');
		expect(chapterWord(3, true)).toBe('Ch. 3');
		expect(stageLine('reminded', 14, true)).toBe('Reminded in Ch. 14');
		expect(stageLine('reminded', null, true)).toBe('Reminded');
		expect(planLine({ stage: 'paid-off', chapter: 12, label: 'The duel' }, true)).toMatch(/Ch\. 12/);
		expect(planLine({ stage: 'paid-off', chapter: null, label: 'The duel' }, true)).toMatch(/The duel/);
	});

	it('name the book too when a series’ books are shown together, and an earlier book always comes first', () => {
		const books = ['Book One', 'Book Two'];
		expect(chapterWord(seriesChapter(1, 3), false, books)).toBe('Chapter 3, Book Two');
		expect(stageLine('paid-off', seriesChapter(0, 40), true, books)).toBe('Paid off in Ch. 40, Book One');
		expect(planLine({ stage: 'paid-off', chapter: seriesChapter(1, 2), label: 'x', books }, true)).toContain('Ch. 2, Book Two');
		expect(seriesChapter(0, 40)).toBeLessThan(seriesChapter(1, 3));
	});
});
