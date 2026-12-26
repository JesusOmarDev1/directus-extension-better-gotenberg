import { TemplateError, TEMPLATE_SYNTAX, TEMPLATE_VALUE } from './errors.ts';
import { CALCULATION, parseCalculation } from './expression.ts';
import type { Expression } from './expression.ts';
import type { ValuePath } from './syntax.ts';
import type { TemplatePosition } from './errors.ts';

/**
 * The closed list of format helpers: `{{money $total "MXN"}}`, `{{number $qty 2}}`,
 * `{{percent $rate}}`, `{{date $due long}}` and `{{datetime $at}}`. `Intl` does the
 * wording; nothing else is formatted and no template text is ever evaluated.
 */
export type Format =
	| { helper: 'money'; currency: string }
	| { helper: 'number'; decimals: number }
	| { helper: 'percent' }
	| { helper: 'date' | 'datetime'; style: DateStyle };

type DateStyle = 'short' | 'medium' | 'long' | 'full';

const HELPERS: readonly string[] = ['money', 'number', 'percent', 'date', 'datetime'];
const STYLES: readonly string[] = ['short', 'medium', 'long', 'full'];
const MAX_DECIMALS = 20;

/** A quoted string, or a run of anything else. */
const ARGUMENT = /\s*(?:("[^"]*"|'[^']*')|([^\s"']+))/y;

export function isHelper(name: string): boolean {
	return HELPERS.includes(name);
}

/** Splits the arguments of one helper into the value it prints and how it prints it. */
export function parseHelper(
	helper: string,
	source: string,
	readPath: (text: string) => ValuePath,
	position: TemplatePosition,
): { value: Expression; format: Format } {
	const fail = (message: string) => new TemplateError(TEMPLATE_SYNTAX, message, position);
	const args: { quoted: boolean; text: string }[] = [];
	const text = source.trim();

	// The value may be a calculation; what follows it are plain arguments.
	CALCULATION.lastIndex = 0;
	const calculation = CALCULATION.test(text) ? parseCalculation(text, 0, readPath, position) : null;

	if (calculation !== null) args.push({ quoted: false, text: '' });

	for (ARGUMENT.lastIndex = calculation?.end ?? 0; ARGUMENT.lastIndex < text.length; ) {
		const match = ARGUMENT.exec(text);

		if (!match) throw fail(`unreadable ${helper} arguments`);

		args.push({ quoted: match[1] !== undefined, text: match[1]?.slice(1, -1) ?? match[2] });
	}

	const [value, option, ...rest] = args;

	if (value === undefined || value.quoted) throw fail(`${helper} needs a field`);
	if (rest.length > 0) throw fail(`too many ${helper} arguments`);

	let format: Format;

	if (helper === 'money') {
		if (option === undefined || !option.quoted || !Intl.supportedValuesOf('currency').includes(option.text)) {
			throw fail('money needs a quoted ISO 4217 currency code');
		}

		format = { helper, currency: option.text };
	} else if (helper === 'number') {
		if (option === undefined || option.quoted || !/^\d+$/.test(option.text) || Number(option.text) > MAX_DECIMALS) {
			throw fail(`number needs its decimals, from 0 to ${MAX_DECIMALS}`);
		}

		format = { helper, decimals: Number(option.text) };
	} else if (helper === 'percent') {
		if (option !== undefined) throw fail('too many percent arguments');

		format = { helper };
	} else {
		if (calculation !== null) throw fail(`${helper} cannot print a calculation`);

		const style = option?.text ?? 'medium';

		if (option?.quoted || !STYLES.includes(style)) throw fail('a date style is short, medium, long or full');

		format = { helper: helper as 'date' | 'datetime', style: style as DateStyle };
	}

	return { value: calculation?.expression ?? { kind: 'path', path: readPath(value.text) }, format };
}

/** `null` and the empty string print nothing; any other unusable value is a value error. */
export function formatValue(
	format: Format,
	value: unknown,
	locale: string,
	timeZone: string,
	position: TemplatePosition,
): string {
	if (value === null || value === '') return '';

	const fail = () => new TemplateError(TEMPLATE_VALUE, `the value is not one ${format.helper} can print`, position);
	const language = usableLocale(locale);

	if (format.helper === 'date' || format.helper === 'datetime') {
		const moment = typeof value === 'string' ? readMoment(value) : null;

		if (moment === null || (format.helper === 'datetime' && !moment.timed)) throw fail();

		return new Intl.DateTimeFormat(language, {
			dateStyle: format.style,
			...(format.helper === 'datetime' && { timeStyle: 'short' }),
			// A value without a zone is already the wall clock to print.
			timeZone: moment.zoned ? timeZone : 'UTC',
		}).format(moment.time);
	}

	const numeric =
		(typeof value === 'number' && Number.isFinite(value)) ||
		typeof value === 'bigint' ||
		(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value));

	if (!numeric) throw fail();

	const options: Intl.NumberFormatOptions =
		format.helper === 'number'
			? { minimumFractionDigits: format.decimals, maximumFractionDigits: format.decimals }
			: format.helper === 'money'
				? { style: 'currency', currency: format.currency }
				: { style: 'percent', maximumFractionDigits: 2 };

	// A decimal string is handed to `Intl` as text, so no digit is lost. A value that
	// rounds to zero prints without a minus sign.
	return new Intl.NumberFormat(language, { ...options, signDisplay: 'negative' as 'auto' }).format(
		value as number,
	);
}

/** An unknown or malformed tag would otherwise format in the server's own language. */
export function usableLocale(locale: string): string {
	try {
		return Intl.DateTimeFormat.supportedLocalesOf(locale).length > 0 ? locale : 'en-US';
	} catch {
		return 'en-US';
	}
}

const MOMENT = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * A `date`, `dateTime` or `timestamp` value as an instant, or `null` when it is none of
 * them or names a day or time that does not exist.
 */
function readMoment(value: string): { time: number; timed: boolean; zoned: boolean } | null {
	const match = MOMENT.exec(value);

	if (!match) return null;

	const [year, month, day, hour, minute, second] = match.slice(1, 7).map((part) => Number(part ?? 0));
	const zone = match[7];
	const offset = zone === undefined || zone === 'Z' ? [0, 0] : [Number(zone.slice(1, 3)), Number(zone.slice(-2))];
	const date = new Date(0);

	// Unlike `Date.UTC`, this keeps a year below 100 as written.
	date.setUTCFullYear(year, month - 1, day);

	if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
	if (hour > 23 || minute > 59 || second > 59 || offset[0] > 23 || offset[1] > 59) return null;

	const ahead = (zone?.startsWith('-') ? -1 : 1) * (offset[0] * 60 + offset[1]);

	date.setUTCHours(hour, minute - ahead, second);

	return { time: date.getTime(), timed: match[4] !== undefined, zoned: zone !== undefined };
}
