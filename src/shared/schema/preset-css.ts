/**
 * The CSS a preset seed may contain (S14).
 *
 * A preset began as "custom properties on `:root` and nothing else". Some of the
 * family-matched presets needed an element rule — `pre`/`code` for a code block, `th` for a
 * data label, `h1`… `h6` for a heading weight — and now every preset carries a complete
 * print stylesheet over the common HTML elements (S1–S2), so the contract allows `:root`
 * plus a closed set of element selectors and five bundle-owned classes,
 * and this module is what enforces it: no `!important`, no `@page`, no id, and no class
 * other than those.
 *
 * Only preset seeds pass through here. They are CSS this bundle ships, so a violation is a
 * developer bug caught by the test suite and by the assertion at module load, not user
 * input to refuse politely. A theme row an operator edited is ordinary theme CSS: the one
 * rule that applies to it at render time is the `@page` guard in
 * `src/generate/document.ts`.
 */

import { maskCssCommentsAndStrings, pageAtRuleEnd } from '../page-rule.ts';

/** Elements a preset may style, each optionally narrowed by a pseudo-class. */
const ALLOWED_ELEMENT =
	/^(?:body|h[1-6]|p|strong|em|table|thead|tbody|th|td|tr|pre|code|ol|ul|li|blockquote|hr|a|figure|figcaption|img)(?::[a-z-]+(?:\([^)]*\))?)*$/i;

/**
 * The two wrapper classes the bundle emits plus the optional English content classes a
 * curated print design styles (`.pdf-note`, `.pdf-total`, `.pdf-status`); a template's
 * own classes are never selectable.
 */
const ALLOWED_CLASS = /^\.(?:pdf-studio-header|pdf-studio-footer|pdf-note|pdf-total|pdf-status)(?::[a-z-]+(?:\([^)]*\))?)*$/i;

/** The custom-property block every preset starts with. */
const ROOT = /^:root$/i;

const IMPORTANT = /!\s*important/i;

/**
 * Every reason this CSS may not be seeded; empty means it complies.
 *
 * Comments and quoted strings are masked before anything is matched, so prose is never a
 * selector: a `td.num { … }` example written inside a comment, or `content: "!important"`,
 * is not a violation.
 */
export function presetCssViolations(css: string): string[] {
	const masked = maskCssCommentsAndStrings(css);
	const violations: string[] = [];

	if (IMPORTANT.test(masked)) violations.push('the seed uses !important');
	if (pageAtRuleEnd(masked) !== null) violations.push('the seed defines @page');

	for (const compound of selectorCompounds(masked)) {
		if (ROOT.test(compound) || ALLOWED_ELEMENT.test(compound) || ALLOWED_CLASS.test(compound)) continue;

		violations.push(`the selector "${compound}" is not allowed in a preset`);
	}

	return violations;
}

/** Fails the module load when a shipped seed carries CSS the contract forbids. */
export function assertPresetSeeds(seeds: readonly { name: string; css: string }[]): void {
	for (const seed of seeds) {
		const [violation] = presetCssViolations(seed.css);

		if (violation !== undefined) {
			throw new Error(`the preset theme "${seed.name}" cannot be seeded: ${violation}.`);
		}
	}
}

/**
 * Every element of a selector list, one compound selector per entry: `table th, td` gives
 * `table`, `th` and `td`. Declarations, at-rule preludes and nested blocks produce none.
 */
function selectorCompounds(css: string): string[] {
	const compounds: string[] = [];
	let prelude = '';

	for (const character of css) {
		if (character === '{') {
			if (!prelude.trim().startsWith('@')) {
				for (const selector of prelude.split(',')) {
					for (const compound of selector.split(/[\s>+~]+/)) {
						if (compound !== '') compounds.push(compound);
					}
				}
			}

			prelude = '';
		} else if (character === ';' || character === '}') {
			prelude = '';
		} else {
			prelude += character;
		}
	}

	return compounds;
}
