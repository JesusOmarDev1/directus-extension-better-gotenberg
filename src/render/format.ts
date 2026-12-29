import { TemplateError, TEMPLATE_SYNTAX, TEMPLATE_VALUE } from './errors.ts';
import { CALCULATION, MAX_DECIMALS, parseCalculation } from './expression.ts';
import type { Expression } from './expression.ts';
import type { ValuePath } from './syntax.ts';
import type { TemplatePosition } from './errors.ts';

/**
 * The closed list of format helpers: `{{money $total "MXN"}}` (or `{{money $total $currency}}`), `{{number $qty 2}}`,
 * `{{percent $rate}}`, `{{date $due long}}` and `{{datetime $at}}`. `Intl` does the
 * wording; nothing else is formatted and no template text is ever evaluated.
 */
export type Format =
	/** A code written in the template, or the field that holds the record's own. */
	| { helper: 'money'; currency: string | ValuePath }
	| { helper: 'number'; decimals: number }
	| { helper: 'percent' }
	| { helper: 'date' | 'datetime'; style: DateStyle };

type DateStyle = 'short' | 'medium' | 'long' | 'full';

const HELPERS: readonly string[] = ['money', 'number', 'percent', 'date', 'datetime'];
const STYLES: readonly string[] = ['short', 'medium', 'long', 'full'];

/**
 * Building an `Intl` object costs far more than using it, so each is built once. The
 * language may come from the request, so the map is emptied when it grows past its bound.
 */
const memos = new Map<string, unknown>();
const MAX_MEMOS = 500;

function memo<T>(key: unknown[], build: () => T): T {
	const id = JSON.stringify(key);
	let built = memos.get(id) as T | undefined;

	if (built === undefined) {
		built = build();
		if (memos.size >= MAX_MEMOS) memos.clear();
		memos.set(id, built);
	}

	return built;
}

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
		const field = option !== undefined && !option.quoted && /^(?:\$|@item(?:\.|$))/.test(option.text);

		if (option === undefined || (!field && (!option.quoted || !isCurrency(option.text)))) {
			throw fail('money needs a quoted ISO 4217 currency code or a field');
		}

		format = { helper, currency: field ? readPath(option.text) : option.text };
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

/** Three capitals the server knows; a stored value is held to the same rule, never adjusted. */
function isCurrency(code: unknown): code is string {
	return typeof code === 'string' && Intl.supportedValuesOf('currency').includes(code);
}

/** `null` and the empty string print nothing; any other unusable value is a value error. */
export function formatValue(
	format: Format,
	value: unknown,
	locale: string,
	timeZone: string,
	position: TemplatePosition,
	resolve: (path: ValuePath) => unknown,
): string {
	let currency = '';

	// Read before the amount, so an unusable code fails even when there is nothing to print.
	if (format.helper === 'money') {
		const code = typeof format.currency === 'string' ? format.currency : resolve(format.currency);

		if (!isCurrency(code)) throw new TemplateError(TEMPLATE_VALUE, 'money needs a usable currency code', position);
		currency = code;
	}

	if (value === null || value === '') return '';

	const fail = () => new TemplateError(TEMPLATE_VALUE, `the value is not one ${format.helper} can print`, position);
	const language = usableLocale(locale);

	if (format.helper === 'date' || format.helper === 'datetime') {
		const moment = typeof value === 'string' ? readMoment(value) : null;

		if (moment === null || (format.helper === 'datetime' && !moment.timed)) throw fail();

		const options: Intl.DateTimeFormatOptions = {
			dateStyle: format.style,
			...(format.helper === 'datetime' && { timeStyle: 'short' }),
			// A value without a zone is already the wall clock to print.
			timeZone: moment.zoned ? timeZone : 'UTC',
		};

		return memo(['date', language, options], () => new Intl.DateTimeFormat(language, options)).format(moment.time);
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
				? { style: 'currency', currency }
				: { style: 'percent', maximumFractionDigits: 2 };

	// A decimal string is handed to `Intl` as text, so no digit is lost. A value that
	// rounds to zero prints without a minus sign.
	const signed: Intl.NumberFormatOptions = { ...options, signDisplay: 'negative' as 'auto' };

	return memo(['number', language, signed], () => new Intl.NumberFormat(language, signed)).format(value as number);
}

/** An unknown or malformed tag would otherwise format in the server's own language. */
export function usableLocale(locale: string): string {
	return memo(['locale', locale], () => {
		try {
			return Intl.DateTimeFormat.supportedLocalesOf(locale).length > 0 ? locale : 'en-US';
		} catch {
			return 'en-US';
		}
	});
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
