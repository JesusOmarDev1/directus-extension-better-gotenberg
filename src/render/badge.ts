import { TemplateError, TEMPLATE_VALUE } from './errors.ts';
import type { TemplatePosition } from './errors.ts';

/**
 * `{{label $status}}` and `{{badge $status}}` (S13): the text and color of a field's
 * choice. The renderer reads no metadata; the caller supplies the choices.
 */

/** One choice of a field; `text: null` prints the stored value. */
export type Choice = { text: string | null; background: string | null; foreground: string | null };

/** The choices of one field, by the stored value as text, so `1` matches `"1"`. */
export type FieldChoices = ReadonlyMap<string, Choice>;

/** The values a marker prints: none for an empty field, several for a multi-value one. */
export function choiceValues(value: unknown, position: TemplatePosition): string[] {
	const values: string[] = [];

	for (const one of Array.isArray(value) ? value : [value]) {
		if (one === null || one === '') continue;

		if (typeof one !== 'string' && typeof one !== 'number' && typeof one !== 'boolean' && typeof one !== 'bigint') {
			throw new TemplateError(TEMPLATE_VALUE, 'label and badge print a value or a list of values', position);
		}

		values.push(String(one));
	}

	return values;
}

/** `pdf-badge--<slug>`: lower case, keeping letters and digits of any script, `_` and `-`. */
export function badgeClass(value: string): string {
	const slug = value
		.normalize('NFC')
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-')
		// The lookbehind starts a trailing run once, so a long run of hyphens stays linear.
		.replace(/^-+|(?<!-)-+$/g, '');

	return slug === '' ? 'pdf-badge' : `pdf-badge pdf-badge--${slug}`;
}

/** Only a hex color is written: nothing else from metadata reaches a style. */
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * The custom properties of a badge, or `''` for the neutral default. They are properties
 * rather than declarations so that a `.pdf-badge` rule of the theme or template wins.
 */
export function badgeColors({ background, foreground }: Choice): string {
	if (background === null || !HEX.test(background)) return '';

	const text = foreground !== null && HEX.test(foreground) ? foreground : readableOn(background);

	return `--pdf-badge-bg:${background};--pdf-badge-fg:${text}`;
}

/** Black or white, whichever contrasts more with the color as it prints on white paper. */
function readableOn(color: string): string {
	let digits = color.slice(1);

	if (digits.length < 6) digits = [...digits].map((digit) => digit + digit).join('');

	const [red, green, blue, alpha = 255] = (digits.match(/../g) as string[]).map((pair) => Number.parseInt(pair, 16));
	const linear = (channel: number) => {
		const share = (channel * alpha + 255 * (255 - alpha)) / (255 * 255);

		return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
	};
	const luminance = 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);

	// Where black and white give the same WCAG contrast.
	return luminance > 0.179 ? '#000000' : '#ffffff';
}
