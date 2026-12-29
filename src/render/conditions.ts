import { toDecimal } from './decimal.ts';
import { TemplateError, TEMPLATE_SYNTAX, TEMPLATE_VALUE } from './errors.ts';
import { CALCULATION, calculate, parseCalculation, rowName } from './expression.ts';
import type { Expression, Totals } from './expression.ts';
import type { TemplatePosition } from './errors.ts';
import type { ValuePath } from './syntax.ts';

/**
 * The condition of an `#if` block: a path tested for presence, or comparisons joined by
 * `and` / `or`, where `and` binds tighter. Parentheses hold a calculation (see
 * `expression.ts`), never a group of tests, and nothing is evaluated as code. The `where`
 * of a loop or a total takes the same conditions, with bare names as fields of each row.
 */
export type Operand =
	| { kind: 'path'; path: ValuePath }
	| { kind: 'calculation'; expression: Expression }
	/** A number literal keeps its source text, so no digit is lost, and is marked as not being text. */
	| { kind: 'literal'; value: string | boolean | null; number: boolean };

export type Operator = '==' | '!=' | '>' | '>=' | '<' | '<=';

export type Condition =
	| { kind: 'present'; path: ValuePath }
	| { kind: 'compare'; operator: Operator; left: Operand; right: Operand }
	| { kind: 'and' | 'or'; terms: Condition[] };

/** A Directus HTML editor may store the operators and quotes as character references. */
const ENTITIES: Record<string, string> = { '&gt;': '>', '&lt;': '<', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

/** `&nbsp;` is a space between words and stays as written inside a quoted string. */
const STRING_OR_NBSP = /("[^"\r\n]*"|'[^'\r\n]*')|&nbsp;/g;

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

/** A quoted string, skipped whole, or a parenthesis. */
const PAREN_OR_STRING = /"[^"\r\n]*"|'[^'\r\n]*'|[()"']/g;

/** Where the `)` closing the `(` at `open` is, or -1. */
export function closingParen(source: string, open: number): number {
	const scan = new RegExp(PAREN_OR_STRING);
	let depth = 0;

	scan.lastIndex = open;

	for (let match = scan.exec(source); match !== null; match = scan.exec(source)) {
		if (match[0] === '"' || match[0] === "'") return -1;
		if (match[0] === '(') depth += 1;
		if (match[0] === ')' && --depth === 0) return match.index;
	}

	return -1;
}

type Token = {
	quoted: string | null;
	operator: Operator | null;
	word: string | null;
	calculation?: Expression;
};

export function decodeEntities(source: string): string {
	return source
		.replace(/&(?:gt|lt|quot|#39|amp);/g, (entity) => ENTITIES[entity])
		.replace(STRING_OR_NBSP, (_match, string: string | undefined) => string ?? ' ');
}

export function parseCondition(
	source: string,
	readPath: (text: string) => ValuePath,
	position: TemplatePosition,
): Condition {
	return readCondition(decodeEntities(source), readPath, position, false);
}

/** The condition of a `where(…)`, from text whose entities are already decoded. */
export function parseFilter(
	source: string,
	readPath: (text: string) => ValuePath,
	position: TemplatePosition,
): Condition {
	const rowPath = (word: string): ValuePath => {
		if (word.startsWith('$') || word === '@item' || word.startsWith('@item.')) return readPath(word);

		const segments = word === 'and' || word === 'or' ? null : rowName(word, position);

		if (segments === null) throw new TemplateError(TEMPLATE_SYNTAX, 'unreadable condition', position);

		return { scope: 'row', segments };
	};

	return readCondition(source, rowPath, position, true);
}

function readCondition(
	source: string,
	readPath: (text: string) => ValuePath,
	position: TemplatePosition,
	filter: boolean,
): Condition {
	const fail = () => new TemplateError(TEMPLATE_SYNTAX, 'unreadable condition', position);
	const text = source.trim();
	const tokens: Token[] = [];

	for (let at = 0; at < text.length; at = TOKEN.lastIndex) {
		CALCULATION.lastIndex = at;

		if (CALCULATION.test(text)) {
			// The paths of a calculation are `$` and `@item`; its bare names are row fields.
			const { expression, end } = parseCalculation(text, at, readPath, position, filter ? 'where cannot hold a total' : null);

			tokens.push({ quoted: null, operator: null, word: null, calculation: expression });
			TOKEN.lastIndex = end;
			continue;
		}

		TOKEN.lastIndex = at;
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
		if (token.calculation) return { kind: 'calculation', expression: token.calculation };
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

/** Everything a condition reads, whether or not evaluation reaches it. */
export function conditionExpressions(condition: Condition): Expression[] {
	if (condition.kind === 'present') return [{ kind: 'path', path: condition.path }];
	if (condition.kind !== 'compare') return condition.terms.flatMap(conditionExpressions);

	return [condition.left, condition.right].flatMap((side): Expression[] => {
		if (side.kind === 'calculation') return [side.expression];

		return side.kind === 'path' ? [side] : [];
	});
}

/** `and` and `or` stop at the first term that decides them, so a guard can precede a path. */
export function evaluateCondition(
	condition: Condition,
	resolve: (path: ValuePath) => unknown,
	position: TemplatePosition,
	totals?: Totals,
): boolean {
	const evaluate = (term: Condition) => evaluateCondition(term, resolve, position, totals);

	switch (condition.kind) {
		case 'present':
			return isPresent(resolve(condition.path));
		case 'and':
			return condition.terms.every(evaluate);
		case 'or':
			return condition.terms.some(evaluate);
		case 'compare': {
			const read = (side: Operand): Side => {
				if (side.kind === 'path') return { value: resolve(side.path), number: false };
				if (side.kind === 'literal') return { value: side.value, number: side.number };

				return { value: calculate(side.expression, resolve, position, totals), number: true };
			};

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
		order = a.comparedTo(b) as number;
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
