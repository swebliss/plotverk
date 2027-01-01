/**
 * Chinese and Japanese are written without spaces, so splitting on spaces sees a whole
 * paragraph as one word. Writers in those languages count characters instead: one each,
 * punctuation none. Korean has spaces and is left alone. Pure module.
 */

/** Han, Hiragana, Katakana, and the Japanese long mark (which Unicode files under no script). */
const CHAR = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u30FC\\uFF70';
const ONE_CHAR = new RegExp(`[${CHAR}]`, 'gu');
/** A stretch of such text with the punctuation touching it. The opening part is capped so a long rule of dashes stays quick. */
const STRETCH = new RegExp(`\\p{P}{0,8}[${CHAR}][${CHAR}\\p{P}\\s]*`, 'gu');

/** Counts the characters of spaceless writing and returns the rest, for the caller to count by spaces. */
export function takeSpacelessWords(text: string): { count: number; rest: string } {
	const count = text.match(ONE_CHAR)?.length ?? 0;
	return count === 0 ? { count, rest: text } : { count, rest: text.replace(STRETCH, ' ') };
}
