import type { BigNumber } from 'bignumber.js';
import { Decimal, toDecimal } from './decimal.ts';
import { TemplateError, TEMPLATE_SYNTAX, TEMPLATE_VALUE } from './errors.ts';
import type { TemplatePosition } from './errors.ts';
import { closingParen, conditionExpressions, evaluateCondition, parseFilter } from './conditions.ts';
import type { Condition } from './conditions.ts';
import type { ValuePath } from './syntax.ts';
import { memberOf } from './translated.ts';

/**
 * Calculations and totals (S9). Nothing is evaluated as code.
 *
 *     sum        := product (("+" | "-") product)*
 *     product    := unary (("*" | "/") unary)*
 *     unary      := "-" unary | "(" sum ")" | round | aggregate | number | path
 *     round      := "round" "(" sum "," decimals ")"
 *     aggregate  := ("sum" | "avg" | "min" | "max") "(" list "," sum ")" | "count" "(" list ")"
 *
 * Binary operators need a space on both sides, because `-`, `+` and `*` may be part of
 * a field name. Inside an aggregate a bare name is a field of each row, and the list may
 * be followed by `where(<condition>)` (see `conditions.ts`).
 */
export type Expression =
	| { kind: 'path'; path: ValuePath }
	/** A field of the row an aggregate is on. */
	| { kind: 'row'; segments: string[] }
	| { kind: 'number'; value: string }
	| { kind: 'negate'; term: Expression }
	| { kind: 'round'; term: Expression; decimals: number }
	| { kind: 'binary'; operator: BinaryOperator; left: Expression; right: Expression }
	| Aggregate;

export type Aggregate =
	| { kind: 'aggregate'; name: 'count'; list: ValuePath; where: Condition | null; term: null }
	| { kind: 'aggregate'; name: 'sum' | 'avg' | 'min' | 'max'; list: ValuePath; where: Condition | null; term: Expression };

type BinaryOperator = '+' | '-' | '*' | '/';

/** Reads `$path` and `@item.path`, as every other marker does. */
type ReadPath = (text: string) => ValuePath;

/** Bounds of one calculation, so a template cannot exhaust the stack or the process. */
const MAX_DEPTH = 20;
const MAX_OPERATIONS = 100;
/** The most digits an operand or an intermediate result may carry. */
const MAX_DIGITS = 1000;
/** A result that went through a division is rounded here, which removes the cut of the quotient. */
const QUOTIENT_PLACES = 20;

/** The most names one dotted path holds: a relation cycle makes any length readable. */
const MAX_SEGMENTS = 20;
/** The most rows the totals and loop filters of one render evaluate. */
const MAX_EVALUATED_ROWS = 5_000_000;

/** The names of a dotted path. */
export function splitPath(path: string, position: TemplatePosition): string[] {
	const segments = path.split('.', MAX_SEGMENTS + 1);

	if (segments.length > MAX_SEGMENTS) {
		throw new TemplateError(TEMPLATE_SYNTAX, `a field path has at most ${MAX_SEGMENTS} segments`, position);
	}

	return segments;
}

/** The most decimals `round` and `number` take. */
export const MAX_DECIMALS = 20;

/** Where a calculation starts: a parenthesis, a `round` or an aggregate call. */
export const CALCULATION = /\s*(?:\(|(?:sum|avg|min|max|count|round)\s*\()/y;

const TOKEN = /\s*(?:([(),])|([^\s(),"']+))/y;
const NUMBER = /^\d+(?:\.\d+)?$/;
const FIELD = /^[^.#/@${}=<>"'\s+*]+(?:\.[^.#/@${}=<>"'\s+*]+)*$/;

/** A bare field name of a row, as its segments; a leading `-` is negation or a descending sort. */
export function rowName(text: string, position: TemplatePosition): string[] | null {
	return FIELD.test(text) && !/^-|[(),]/.test(text) ? splitPath(text, position) : null;
}

/**
 * Reads the one calculation starting at `from`; `end` is the index right after it.
 * `totalRefused` is given where bare names are row fields and a total cannot stand.
 */
export function parseExpression(
	source: string,
	from: number,
	readPath: ReadPath,
	position: TemplatePosition,
	totalRefused: string | null = null,
): { expression: Expression; end: number } {
	const fail = (message = 'unreadable calculation') => new TemplateError(TEMPLATE_SYNTAX, message, position);
	const spacing = () => fail('put spaces around + - * / in a calculation');
	let cursor = from;
	let depth = 0;
	let operations = 0;

	const peek = (): { text: string; start: number; end: number } | null => {
		TOKEN.lastIndex = cursor;
		const match = TOKEN.exec(source);

		if (!match) return null;

		const text = match[1] ?? match[2];

		return { text, start: TOKEN.lastIndex - text.length, end: TOKEN.lastIndex };
	};

	const expect = (text: string): void => {
		const token = peek();

		if (token?.text !== text) throw fail();
		cursor = token.end;
	};

	const operate = (): void => {
		operations += 1;
		if (operations > MAX_OPERATIONS) throw fail(`a calculation holds at most ${MAX_OPERATIONS} operations`);
	};

	const open = (): void => {
		expect('(');
		depth += 1;
		if (depth > MAX_DEPTH) throw fail(`parentheses nest ${MAX_DEPTH} levels at most`);
	};

	const close = (): void => {
		expect(')');
		depth -= 1;
	};

	const chain = (operators: readonly string[], term: () => Expression): Expression => {
		let left = term();
		let token = peek();

		for (; token !== null && operators.includes(token.text); token = peek()) {
			if (!/\s/.test(source[token.start - 1] ?? '') || !/\s/.test(source[token.end] ?? '')) throw spacing();

			cursor = token.end;
			operate();
			left = { kind: 'binary', operator: token.text as BinaryOperator, left, right: term() };
		}

		// `$a -1`: after a value, an operator that touches what follows it.
		if (token !== null && /^[-+*/]./.test(token.text)) throw spacing();

		return left;
	};

	const sum = (row: boolean): Expression => chain(['+', '-'], () => chain(['*', '/'], () => unary(row)));

	const unary = (row: boolean): Expression => {
		const token = peek();

		if (token === null) throw fail();

		// A minus may touch what it negates.
		if (token.text.startsWith('-')) {
			cursor = token.start + 1;
			operate();

			return { kind: 'negate', term: unary(row) };
		}

		if (token.text === '(') {
			open();
			const inner = sum(row);

			close();

			return inner;
		}

		cursor = token.end;

		if (token.text === 'round' && peek()?.text === '(') return round(row);

		if (/^(?:sum|avg|min|max|count)$/.test(token.text) && peek()?.text === '(') {
			if (row) throw fail(totalRefused ?? 'a total cannot hold another total');

			return aggregate(token.text as Aggregate['name']);
		}

		return operand(token.text, row);
	};

	const round = (row: boolean): Expression => {
		const refused = () => fail(`round needs its decimals, from 0 to ${MAX_DECIMALS}`);

		operate();
		open();
		const term = sum(row);

		if (peek()?.text !== ',') throw refused();
		expect(',');

		const decimals = peek();

		if (decimals === null || !/^\d+$/.test(decimals.text) || Number(decimals.text) > MAX_DECIMALS) throw refused();
		cursor = decimals.end;
		close();

		return { kind: 'round', term, decimals: Number(decimals.text) };
	};

	const operand = (text: string, row: boolean): Expression => {
		if (NUMBER.test(text)) return { kind: 'number', value: text };

		if (text.startsWith('$') || text === '@item' || text.startsWith('@item.')) {
			if (/[+*/]|.\$|-@/.test(text)) throw spacing();

			return { kind: 'path', path: readPath(text) };
		}

		if (/[+*/$]/.test(text)) throw spacing();
		if (!row || !FIELD.test(text)) throw fail();

		return { kind: 'row', segments: splitPath(text, position) };
	};

	const aggregate = (name: Aggregate['name']): Expression => {
		open();
		const token = peek();

		if (token === null || !/^(?:\$|@item\.)/.test(token.text)) throw fail(`${name} needs a list`);

		cursor = token.end;
		const list = readPath(token.text);
		const where = filter();
		let node: Aggregate;

		if (name === 'count') node = { kind: 'aggregate', name, list, where, term: null };
		else {
			expect(',');
			node = { kind: 'aggregate', name, list, where, term: sum(true) };
		}

		close();

		return node;
	};

	const filter = (): Condition | null => {
		if (peek()?.text !== 'where') return null;
		cursor = (peek() as { end: number }).end;

		const opening = peek();
		const end = opening?.text === '(' ? closingParen(source, opening.start) : -1;

		if (end === -1) throw fail();
		cursor = end + 1;

		return parseFilter(source.slice((opening as { end: number }).end, end), readPath, position);
	};

	const expression = unary(totalRefused !== null);

	return { expression, end: cursor };
}

/**
 * The calculation a marker or a condition holds. Parentheses around a single value
 * calculate nothing and are rejected, so `($a)` stays the mistake it always was.
 */
export function parseCalculation(
	source: string,
	from: number,
	readPath: ReadPath,
	position: TemplatePosition,
	totalRefused: string | null = null,
): { expression: Expression; end: number } {
	const parsed = parseExpression(source, from, readPath, position, totalRefused);

	if (parsed.expression.kind === 'path' || parsed.expression.kind === 'number') {
		throw new TemplateError(TEMPLATE_SYNTAX, 'unreadable calculation', position);
	}

	return parsed;
}

type Resolve = (path: ValuePath) => unknown;

type Result = { number: BigNumber; divided: boolean };

/**
 * The totals of one render, by node and list, so a total in a loop is computed once.
 * `null` marks a total that reads `@item`. Never kept past the render: records change.
 * `rows` counts what the totals and loop filters of the render have evaluated.
 */
export type Totals = { cache: Map<Aggregate, Map<unknown[], Result | null> | null>; rows: number };

/** Counts rows before they are evaluated; a cached total never comes here again. */
export function countEvaluated(totals: Totals, rows: number, position: TemplatePosition): void {
	totals.rows += rows;

	if (totals.rows > MAX_EVALUATED_ROWS) {
		throw new TemplateError(TEMPLATE_VALUE, `totals and filters evaluate more than ${MAX_EVALUATED_ROWS} rows`, position);
	}
}

/**
 * The exact result as a plain decimal string, or `null` for the average, minimum or
 * maximum of an empty list. Anything that is not a number is a value error.
 */
export function calculate(expression: Expression, resolve: Resolve, position: TemplatePosition, totals?: Totals): string | null {
	const result = evaluate(expression, resolve, null, position, totals);

	if (result === null) return null;

	const number = result.divided ? result.number.decimalPlaces(QUOTIENT_PLACES) : result.number;

	// Zero has no sign.
	return number.isZero() ? '0' : number.toFixed();
}

type Row = { value: unknown; index: number };

function evaluate(
	expression: Expression,
	resolve: Resolve,
	row: Row | null,
	position: TemplatePosition,
	totals?: Totals,
): Result | null {
	const where = row === null ? '' : ` in row ${row.index}`;
	const fail = (message: string) => new TemplateError(TEMPLATE_VALUE, `${message}${where}`, position);

	const bounded = (number: BigNumber, divided: boolean): Result => {
		// A quotient carries its own 40 places; only its size can grow.
		if (!number.isFinite() || (number.e as number) >= MAX_DIGITS || (number.decimalPlaces() as number) > MAX_DIGITS) {
			throw fail(`a calculation goes over ${MAX_DIGITS} digits`);
		}

		return { number, divided };
	};

	const read = (value: unknown): Result => {
		// Checked before conversion: the cost of exact arithmetic grows with the digits.
		if (typeof value === 'string' && value.length > MAX_DIGITS + 2) {
			throw fail(`a calculation goes over ${MAX_DIGITS} digits`);
		}

		const number = toDecimal(value);

		if (number === null) throw fail('a calculation needs a number');

		return bounded(number, false);
	};

	const required = (term: Expression): Result => {
		const result = evaluate(term, resolve, row, position, totals);

		if (result === null) throw fail('a calculation needs a number');

		return result;
	};

	switch (expression.kind) {
		case 'number':
			return read(expression.value);

		case 'path':
			return read(resolve(expression.path));

		case 'row': {
			// In a filter there is no total around: the caller resolves the row.
			if (row === null) return read(resolve({ scope: 'row', segments: expression.segments }));

			return read(readRow(row.value, expression.segments, () => fail('field not available')));
		}

		case 'negate': {
			const term = required(expression.term);

			return { number: term.number.negated(), divided: term.divided };
		}

		case 'round': {
			const term = required(expression.term);
			// The cut of a quotient is removed first, so 0.005 / 7 * 7 rounds as 0.005.
			const exact = term.divided ? term.number.decimalPlaces(QUOTIENT_PLACES) : term.number;

			return bounded(exact.decimalPlaces(expression.decimals, Decimal.ROUND_HALF_UP), false);
		}

		case 'binary': {
			const left = required(expression.left);
			const right = required(expression.right);
			const divided = left.divided || right.divided;

			switch (expression.operator) {
				case '+':
					return bounded(left.number.plus(right.number), divided);
				case '-':
					return bounded(left.number.minus(right.number), divided);
				case '*':
					return bounded(left.number.times(right.number), divided);
				case '/':
					if (right.number.isZero()) throw fail('division by zero');

					return bounded(left.number.dividedBy(right.number), true);
			}
		}

		case 'aggregate':
			return cachedTotal(expression, resolve, position, totals);
	}
}

function readRow(row: unknown, segments: string[], unavailable: () => TemplateError): unknown {
	let value = row;

	for (const segment of segments) {
		value = memberOf(value, segment);
		if (value === null || typeof value !== 'object' || !Object.hasOwn(value, segment)) throw unavailable();

		value = (value as Record<string, unknown>)[segment];
	}

	return value;
}

/** Whether a part of a total reads `@item`, which may differ between evaluations. */
function readsItem(expression: Expression): boolean {
	switch (expression.kind) {
		case 'path':
			return expression.path.scope === 'item';
		case 'negate':
		case 'round':
			return readsItem(expression.term);
		case 'binary':
			return readsItem(expression.left) || readsItem(expression.right);
		default:
			return false;
	}
}

function cachedTotal(node: Aggregate, resolve: Resolve, position: TemplatePosition, totals?: Totals): Result | null {
	let lists = totals?.cache.get(node);

	if (totals !== undefined && lists === undefined) {
		const parts = node.where === null ? [] : conditionExpressions(node.where);

		if (node.term !== null) parts.push(node.term);
		lists = parts.some(readsItem) ? null : new Map();
		totals.cache.set(node, lists);
	}

	if (!lists) return total(node, resolve, position, totals);

	// The list itself may be `@item.children`, so the result is kept for the list it came from.
	const list = resolve(node.list);

	if (!Array.isArray(list)) return total(node, resolve, position, totals);

	let result = lists.get(list);

	if (result === undefined) {
		result = total(node, resolve, position, totals);
		lists.set(list, result);
	}

	return result;
}

function total(node: Aggregate, resolve: Resolve, position: TemplatePosition, totals?: Totals): Result | null {
	const list = resolve(node.list);

	if (!Array.isArray(list)) throw new TemplateError(TEMPLATE_VALUE, 'a total expects a list', position);
	if (totals !== undefined) countEvaluated(totals, list.length, position);
	// Rows keep their position in the list, so a message still names the right one.
	let rows = list.map((value: unknown, index) => ({ value, index: index + 1 }));
	const where = node.where;

	if (where !== null) {
		rows = rows.filter(({ value, index }) => {
			const unavailable = () => new TemplateError(TEMPLATE_VALUE, `field not available in row ${index}`, position);
			const read = (path: ValuePath) => (path.scope === 'row' ? readRow(value, path.segments, unavailable) : resolve(path));

			return evaluateCondition(where, read, position);
		});
	}

	if (node.name === 'count') return { number: new Decimal(rows.length), divided: false };

	let result: Result | null = null;
	let divided = false;

	for (const row of rows) {
		const item = evaluate(node.term, resolve, row, position) as Result;

		divided ||= item.divided;

		if (result === null) result = item;
		else if (node.name === 'min') result = item.number.isLessThan(result.number) ? item : result;
		else if (node.name === 'max') result = item.number.isGreaterThan(result.number) ? item : result;
		else result = { number: result.number.plus(item.number), divided };
	}

	if (result === null) return node.name === 'sum' ? { number: new Decimal(0), divided: false } : null;
	if (node.name === 'avg') return { number: result.number.dividedBy(rows.length), divided: true };

	return { number: result.number, divided };
}
