/**
 * The one `@page` detector, shared by the preview sheet sizing and the preset seed contract.
 * Comments and strings are masked and CSS escapes decoded, so `@p\61 ge` is caught while
 * a commented or quoted `@page` is not.
 */
export function maskCssCommentsAndStrings(css: string): string {
	let masked = '';
	let quote: '"' | "'" | null = null;

	for (let index = 0; index < css.length; index += 1) {
		const current = css[index] ?? '';
		const next = css[index + 1] ?? '';

		if (quote !== null) {
			masked += ' ';

			if (current === '\\') {
				masked += next === '' ? '' : ' ';
				index += 1;
			} else if (current === quote) {
				quote = null;
			}

			continue;
		}

		if (current === '/' && next === '*') {
			masked += '  ';
			index += 1;

			while (index + 1 < css.length && !(css[index] === '*' && css[index + 1] === '/')) {
				masked += ' ';
				index += 1;
			}

			if (index + 1 < css.length) {
				masked += '  ';
				index += 1;
			}

			continue;
		}

		if (current === '"' || current === "'") {
			quote = current;
			masked += ' ';
			continue;
		}

		masked += current;
	}

	return masked;
}

/** The index just past the name of the first `@page` in masked CSS, or `null`. */
export function pageAtRuleEnd(masked: string): number | null {
	for (const atRule of masked.matchAll(/@((?:\\[0-9a-f]{1,6}\s?|\\[^\r\n]|[-_a-z0-9])+)/gi)) {
		const name = (atRule[1] ?? '').replace(
			/\\([0-9a-f]{1,6})\s?|\\([^\r\n])/gi,
			(_match, hexadecimal: string | undefined, escaped: string | undefined) =>
				hexadecimal === undefined ? escaped ?? '' : String.fromCodePoint(Number.parseInt(hexadecimal, 16)),
		);

		if (name.toLowerCase() === 'page') return atRule.index + atRule[0].length;
	}

	return null;
}
