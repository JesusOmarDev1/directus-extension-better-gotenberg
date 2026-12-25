import { TemplateError, TEMPLATE_SYNTAX, TEMPLATE_VALUE } from './errors.ts';
import type { TemplatePosition } from './errors.ts';
import type { ValuePath } from './syntax.ts';

/**
 * The condition of an `#if` block: a path tested for presence, or comparisons joined by
 * `and` / `or`, where `and` binds tighter. There are no parentheses and no arithmetic,
 * and nothing is evaluated as code.
 */
export type Operand =
	| { kind: 'path'; path: ValuePath }
	/** A number literal keeps its source text, so no digit is lost, and is marked as not being text. */
	| { kind: 'literal'; value: string | boolean | null; number: boolean };

export type Operator = '==' | '!=' | '>' | '>=' | '<' | '<=';

export type Condition =
	| { kind: 'present'; path: ValuePath }
	| { kind: 'compare'; operator: Operator; left: Operand; right: Operand }
	| { kind: 'and' | 'or'; terms: Condition[] };

/** A Directus HTML editor may store the operators and quotes as character references. */
const ENTITIES: Record<string, string> = { '&gt;': '>', '&lt;': '<', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

/** A quoted string on one line, an operator, or a run of anything else. */
const TOKEN = /\s*(?:("[^"\r\n]*"|'[^'\r\n]*')|(==|!=|>=|<=|>|<)|((?:(?!!=)[^\s"'=<>])+))/y;

/** The end of an `#if` marker, or a quoted string whose `}}` does not end it. */
const CLOSE_OR_STRING = /(\}\})|("|'|&quot;|&#39;)(?:(?!\2)[^\r\n])*\2/g;

const NUMBER_LITERAL = /^-?\d+(?:\.\d+)?$/;

/** Where the `}}` of the `#if` marker starting before `from` is, or -1. */
export function conditionEnd(source: string, from: number): number {
	CLOSE_OR_STRING.lastIndex = from;

	for (let match = CLOSE_OR_STRING.exec(source); match !== null; match = CLOSE_OR_STRING.exec(source)) {
		if (match[1] !== undefined) return match.index;
	}

	return -1;
}

type Token = { quoted: string | null; operator: Operator | null; word: string | null };

export function decodeEntities(source: string): string {
	return source.replace(/&(?:gt|lt|quot|#39|amp);/g, (entity) => ENTITIES[entity]);
}

export function parseCondition(
	source: string,
	readPath: (text: string) => ValuePath,
	position: TemplatePosition,
): Condition {
	const fail = () => new TemplateError(TEMPLATE_SYNTAX, 'unreadable condition', position);
	const text = decodeEntities(source).trim();
	const tokens: Token[] = [];

	for (TOKEN.lastIndex = 0; TOKEN.lastIndex < text.length; ) {
		const match = TOKEN.exec(text);

		if (!match) throw fail();

		tokens.push({
			quoted: match[1]?.slice(1, -1) ?? null,
			operator: (match[2] as Operator | undefined) ?? null,
			word: match[3] ?? null,
		});
	}

	let next = 0;

	const operand = (): Operand => {
		const token = tokens[next++];

		if (!token || token.operator !== null) throw fail();
		if (token.quoted !== null) return { kind: 'literal', value: token.quoted, number: false };

		const word = token.word as string;

		if (word === 'true' || word === 'false') return { kind: 'literal', value: word === 'true', number: false };
		if (word === 'null') return { kind: 'literal', value: null, number: false };
		if (NUMBER_LITERAL.test(word)) return { kind: 'literal', value: word, number: true };

		return { kind: 'path', path: readPath(word) };
	};

	const comparison = (): Condition => {
		const left = operand();
		const operator = tokens[next]?.operator ?? null;

		if (operator === null) {
			// A literal alone is not a test.
			if (left.kind !== 'path') throw fail();

			return { kind: 'present', path: left.path };
		}

		next += 1;

		return { kind: 'compare', operator, left, right: operand() };
	};

	const joined = (word: 'and' | 'or', term: () => Condition): Condition => {
		const terms = [term()];

		while (tokens[next]?.word === word) {
			next += 1;
			terms.push(term());
		}

		return terms.length === 1 ? terms[0] : { kind: word, terms };
	};

	const condition = joined('or', () => joined('and', comparison));

	if (next !== tokens.length) throw fail();

	return condition;
}

/** Every path a condition names, whether or not evaluation reaches it. */
export function conditionPaths(condition: Condition): ValuePath[] {
	if (condition.kind === 'present') return [condition.path];
	if (condition.kind !== 'compare') return condition.terms.flatMap(conditionPaths);

	return [condition.left, condition.right].flatMap((side) => (side.kind === 'path' ? [side.path] : []));
}

/** `and` and `or` stop at the first term that decides them, so a guard can precede a path. */
export function evaluateCondition(
	condition: Condition,
	resolve: (path: ValuePath) => unknown,
	position: TemplatePosition,
): boolean {
	const evaluate = (term: Condition) => evaluateCondition(term, resolve, position);

	switch (condition.kind) {
		case 'present':
			return isPresent(resolve(condition.path));
		case 'and':
			return condition.terms.every(evaluate);
		case 'or':
			return condition.terms.some(evaluate);
		case 'compare': {
			const read = (side: Operand) =>
				side.kind === 'path'
					? { value: resolve(side.path), number: false }
					: { value: side.value, number: side.number };

			return compare(condition.operator, read(condition.left), read(condition.right), position);
		}
	}
}

/** The presence list of the approved contract. */
function isPresent(value: unknown): boolean {
	if (value === null || value === undefined || value === false || value === '') return false;
	if (typeof value === 'string') return value.trim() !== '';
	if (Array.isArray(value)) return value.length > 0;

	return true;
}

type Side = { value: unknown; number: boolean };

/**
 * Two numbers, or numeric strings, compare as exact decimals. Otherwise values are equal
 * only when identical, and only two strings are ordered, as text. `null` and booleans are
 * never ordered.
 */
function compare(operator: Operator, left: Side, right: Side, position: TemplatePosition): boolean {
	const isList = (value: unknown) => value !== null && typeof value === 'object';

	// A relation or list can be tested against `null`, and nothing else.
	if ((isList(left.value) && right.value !== null) || (isList(right.value) && left.value !== null)) {
		throw new TemplateError(TEMPLATE_VALUE, 'a condition cannot compare a list or an object', position);
	}

	const a = toDecimal(left.value);
	const b = toDecimal(right.value);
	let order: number;

	if (a !== null && b !== null) {
		order = compareDecimals(a, b);
	} else if (operator === '==' || operator === '!=') {
		return (left.value === right.value) === (operator === '==');
	} else if (typeof left.value === 'string' && typeof right.value === 'string' && !left.number && !right.number) {
		order = left.value < right.value ? -1 : Number(left.value > right.value);
	} else {
		return false;
	}

	switch (operator) {
		case '==':
			return order === 0;
		case '!=':
			return order !== 0;
		case '>':
			return order > 0;
		case '>=':
			return order >= 0;
		case '<':
			return order < 0;
		case '<=':
			return order <= 0;
	}
}

/** Digits without leading zeros before the point or trailing zeros after it; zero is not negative. */
type Decimal = { negative: boolean; integer: string; fraction: string };

/** A number, or a string written as a plain decimal, as exact digits; `null` for anything else. */
function toDecimal(value: unknown): Decimal | null {
	if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return null;

	// Only a JavaScript number prints an exponent of its own; in a string it is text.
	const match = (typeof value === 'string' ? /^(-?)(\d+)(?:\.(\d+))?$/ : /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/).exec(
		String(value),
	);

	if (!match) return null;

	const [, sign, whole, rest = '', exponent = '0'] = match;
	const point = whole.length + Number(exponent);
	const digits = '0'.repeat(Math.max(0, -point)) + whole + rest;
	const split = Math.max(0, point);
	const integer = digits.slice(0, split).padEnd(split, '0').replace(/^0+/, '');
	const fraction = digits.slice(split).replace(/0+$/, '');

	return { negative: sign === '-' && (integer !== '' || fraction !== ''), integer, fraction };
}

function compareDecimals(a: Decimal, b: Decimal): number {
	if (a.negative !== b.negative) return a.negative ? -1 : 1;

	const order = (x: string, y: string) => (x < y ? -1 : Number(x > y));
	const magnitude =
		Math.sign(a.integer.length - b.integer.length) || order(a.integer, b.integer) || order(a.fraction, b.fraction);

	return a.negative ? -magnitude || 0 : magnitude;
}
