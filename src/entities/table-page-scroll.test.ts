import { readFileSync } from 'fs';
import { join } from 'path';

// The Codex Table keeps swipes to itself (overscroll-behavior: contain). Where the
// PAGE scrolls instead, that would leave the writer stuck: the last rows out of reach.
const css = readFileSync(join(__dirname, '../../styles.css'), 'utf8').replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('with the explanation above the Table, a swipe or wheel over the table still moves the page', () => {
	const rule = /\.sg-codex-gallery--explained \.sg-codex-table-frame \{([^}]*)\}/.exec(css)?.[1];
	expect(rule).toContain('overscroll-behavior-y: auto');
});

test('and on short screens, where the page scrolls too', () => {
	const at = css.indexOf('@media (max-height: 520px)', css.indexOf('scroll-padding-top: 44px'));
	expect(/\.sg-codex-table-frame \{([^}]*)\}/.exec(css.slice(at))?.[1]).toContain('overscroll-behavior-y: auto');
});
