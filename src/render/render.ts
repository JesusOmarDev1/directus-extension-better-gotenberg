import { badgeClass, badgeColors, choiceValues } from './badge.ts';
import type { FieldChoices } from './badge.ts';
import { evaluateCondition } from './conditions.ts';
import { TemplateError, TEMPLATE_VALUE } from './errors.ts';
import { calculate, countEvaluated } from './expression.ts';
import type { Totals } from './expression.ts';
import type { TemplatePosition } from './errors.ts';
import { formatValue } from './format.ts';
import { sortRows } from './sort.ts';
import { memberOf } from './translated.ts';
import { FILE_ID, parseTemplate } from './syntax.ts';
import type { EachNode, ImageNode, LabelNode, TemplateNode, ValuePath } from './syntax.ts';

/** The record a template is rendered with, as read through the request accountability. */
export type TemplateRecord = Record<string, unknown>;

/** Parsed template nodes that can render any number of records (S29). */
export type CompiledTemplate = readonly TemplateNode[];

/** One evaluated `{{image}}` marker: the file it names, its box and where it stands. */
export type ImageRequest = { id: string; width: number | null; height: number | null; line: number; column: number };

/**
 * Request-level values the template may render beside the record (S2).
 *
 * `logo` is the already validated data URI the document composition accepts; the
 * renderer never reads a file and only writes the fixed decorative logo element.
 */
export type RenderOptions = {
	logo?: string | null;
	/**
	 * The data URI of each image the template asks for (S11). The renderer reads no file: the
	 * caller loads them. Without it, or for an empty answer, `{{image}}` prints nothing.
	 */
	image?: ((request: ImageRequest) => string) | null;
	/**
	 * The choices of a `{{label}}` or `{{badge}}` field, named by its path from the record
	 * (S13). Without them the stored value prints.
	 */
	choices?: ((field: string) => FieldChoices | null) | null;
	/** Text output for a value that is not HTML: nothing is escaped, `{{logo}}` and `{{image}}` print nothing. */
	plain?: boolean;
	/** Language tag the format helpers write in; `en-US` without one (S7). */
	locale?: string | null;
	/** IANA zone that values carrying `Z` or an offset are converted to; UTC without one (S8). */
	timeZone?: string | null;
};

type Scope = {
	record: TemplateRecord;
	item: unknown;
	hasItem: boolean;
	logo: string | null;
	image: RenderOptions['image'];
	choices: RenderOptions['choices'];
	/** The path of the list the innermost loop repeats over. */
	itemPath: string[];
	plain: boolean;
	locale: string;
	timeZone: string;
	/** Innermost source block, or `null` outside every block. */
	block: number | null;
	/** Where that block is, for what has no position of its own. */
	at: TemplatePosition;
	inLoop: boolean;
	/** Shared by the whole render: rows printed by nested loops and characters printed so far. */
	repeated: { rows: number; output: number };
	/** Shared by the whole render: the totals already computed. */
	totals: Totals;
};

/**
 * Nested loops multiply a template's own `padTo` numbers and related list sizes, so the
 * rows a loop inside another repeats are bounded. A top-level loop is not.
 */
const MAX_REPEATED_ROWS = 100_000;

/** What one render may print, the data of its images apart. */
const MAX_OUTPUT = 10_000_000;

/**
 * Rejects a template that cannot render, without reading any record.
 *
 * Callers use it at save time and before loading data, so a structural mistake and a
 * marker inside an HTML attribute never depend on a record being available.
 */
export function validateTemplate(source: string): void {
	parseTemplate(source);
}

/** Renders one compiled template against one record. */
export function renderCompiledTemplate(
	nodes: CompiledTemplate,
	record: TemplateRecord,
	options: RenderOptions = {},
): string {
	const logo = typeof options.logo === 'string' && options.logo !== '' ? options.logo : null;

	return renderNodes(nodes, { record, item: null, hasItem: false, logo, image: options.image, choices: options.choices, itemPath: [], plain: options.plain === true, locale: options.locale || 'en-US', timeZone: options.timeZone || 'UTC', block: null, at: { line: 1, column: 1 }, inLoop: false, repeated: { rows: 0, output: 0 }, totals: { cache: new Map(), rows: 0 } });
}

/** Parses a template once so a batch can render every record from the same nodes. */
export function compileTemplate(source: string): CompiledTemplate {
	return parseTemplate(source);
}

/** Renders the approved template syntax against one record. */
export function renderTemplate(source: string, record: TemplateRecord, options: RenderOptions = {}): string {
	return renderCompiledTemplate(compileTemplate(source), record, options);
}

function renderNodes(nodes: readonly TemplateNode[], scope: Scope): string {
	let html = '';

	// Only what a node itself prints is counted: a block's text was counted inside it.
	const print = (text: string, position: TemplatePosition = scope.at, uncounted = 0): void => {
		scope.repeated.output += text.length - uncounted;

		if (scope.repeated.output > MAX_OUTPUT) {
			throw new TemplateError(TEMPLATE_VALUE, `a document goes over ${MAX_OUTPUT} characters`, position);
		}

		html += text;
	};

	for (const node of nodes) {
		switch (node.kind) {
			case 'text':
				print(node.opensMarker && !scope.plain ? `${node.value.slice(0, -1)}&lt;` : node.value);
				break;

			case 'value': {
				const resolve = (path: ValuePath) => resolveValue(path, scope, node);
				const value = node.expression.kind === 'path'
					? resolve(node.expression.path)
					: calculate(node.expression, resolve, node, scope.totals);
				const text = node.format === null
					? printValue(value, node)
					: formatValue(node.format, value, scope.locale, scope.timeZone, node, resolve);

				if (scope.plain) print(text, node);
				else print(node.css === null ? escapeHtml(text) : escapeCss(text, node.css === 'code'), node);
				break;
			}

			case 'label':
				print(renderLabel(node, scope), node);
				break;

			case 'blank':
				// Blank rows only render through the padded branch of an `#each`.
				break;

			case 'logo':
				if (!scope.plain) print(renderLogo(scope.logo));
				break;

			case 'image':
				if (!scope.plain) {
					const { element, data } = renderImage(node, scope);

					print(element, node, data);
				}
				break;

			case 'if': {
				const inner: Scope = { ...scope, block: node.block, at: node };
				const holds = evaluateCondition(node.condition, (path) => resolveValue(path, inner, node), node, inner.totals);
				const branch = holds ? node.consequent : (node.alternate ?? []);

				html += renderNodes(branch, inner);
				break;
			}

			case 'each':
				html += renderEach(node, scope);
				break;
		}
	}

	return html;
}

function renderEach(node: EachNode, scope: Scope): string {
	const inner: Scope = { ...scope, block: node.block, at: node, inLoop: true, itemPath: fieldPath(node.path, scope) };
	const list = resolveValue(node.path, inner, node);

	if (!Array.isArray(list)) throw new TemplateError(TEMPLATE_VALUE, 'the loop expects a list', node);

	const collection = arrangeRows(node, list, scope);

	if (collection.length === 0) {
		// The `else` branch stands where the rows would be, so the padding still follows it.
		const empty = node.alternate === null ? '' : renderNodes(node.alternate, { ...inner, item: null, hasItem: false });

		return empty + renderBlank(node, scope, node.padTo ?? 0);
	}

	let html = '';

	for (const item of collection) {
		if (scope.inLoop) countRow(scope, node);
		html += renderNodes(node.body, { ...inner, item, hasItem: true });
	}

	if (node.padTo !== null) html += renderBlank(node, scope, Math.max(0, node.padTo - collection.length));

	return html;
}

/** The rows a loop prints: those its `where` keeps, in its `sort` order, as a new list. */
function arrangeRows(node: EachNode, list: unknown[], scope: Scope): unknown[] {
	const { where, sort } = node;
	// `$` and `@item` are read around the loop; only a bare name is read from the row.
	const outer: Scope = { ...scope, block: node.block };
	const fromRow = (row: unknown, segments: string[]) =>
		resolveValue({ scope: 'item', segments }, { ...outer, item: row, hasItem: true }, node);
	if (where !== null) countEvaluated(scope.totals, list.length, node);

	const rows = where === null
		? list
		: list.filter((row) => evaluateCondition(
			where,
			(path) => (path.scope === 'row' ? fromRow(row, path.segments) : resolveValue(path, outer, node)),
			node,
		));

	return sort === null ? rows : sortRows(rows, sort, scope.locale, fromRow, node);
}

function renderBlank(node: EachNode, outer: Scope, count: number): string {
	if (node.blank === null) return '';

	let html = '';

	for (let index = 0; index < count; index += 1) {
		if (outer.inLoop) countRow(outer, node);
		html += renderNodes(node.blank, { ...outer, block: node.block, at: node, inLoop: true, item: null, hasItem: false });
	}

	return html;
}

function countRow(scope: Scope, position: TemplatePosition): void {
	scope.repeated.rows += 1;

	if (scope.repeated.rows > MAX_REPEATED_ROWS) {
		throw new TemplateError(TEMPLATE_VALUE, `nested loops repeat more than ${MAX_REPEATED_ROWS} rows`, position);
	}
}

function resolveValue(path: ValuePath, scope: Scope, position: TemplatePosition): unknown {
	if (path.scope === 'item' && !scope.hasItem) throw unavailable(scope.block, position);

	let value: unknown = path.scope === 'item' ? scope.item : scope.record;

	for (const segment of path.segments) {
		value = memberOf(value, segment);
		if (value === null || typeof value !== 'object') throw unavailable(scope.block, position);

		const container = value as Record<string, unknown>;

		if (!Object.hasOwn(container, segment) || container[segment] === undefined) {
			throw unavailable(scope.block, position);
		}

		value = container[segment];
	}

	return value;
}

function fieldPath(path: ValuePath, scope: Scope): string[] {
	return path.scope === 'item' ? [...scope.itemPath, ...path.segments] : path.segments;
}

/** Each value's choice text, or its badge element (S13); several are joined. */
function renderLabel(node: LabelNode, scope: Scope): string {
	const values = choiceValues(resolveValue(node.path, scope, node), node);
	const choices = values.length === 0 ? null : (scope.choices?.(fieldPath(node.path, scope).join('.')) ?? null);
	const badge = node.badge && !scope.plain;
	const parts = values.map((value) => {
		const choice = choices?.get(value);
		const text = choice?.text ?? value;

		if (scope.plain) return text;
		if (!badge) return escapeHtml(text);

		const colors = choice ? badgeColors(choice) : '';

		return `<span class="${escapeHtml(badgeClass(value))}"${colors && ` style="${colors}"`}>${escapeHtml(text)}</span>`;
	});

	return parts.join(badge ? ' ' : ', ');
}

/**
 * The one fixed image element, and how much of it is the image's data. A file field is a bare id, or the file itself when the
 * record query expanded it.
 */
function renderImage(node: ImageNode, scope: Scope): { element: string; data: number } {
	const nothing = { element: '', data: 0 };
	let value: unknown = 'id' in node.source ? node.source.id : resolveValue(node.source.path, scope, node);

	if (value !== null && typeof value === 'object') value = (value as { id?: unknown }).id;
	if (value === null || value === '') return nothing;

	if (typeof value !== 'string' || !FILE_ID.test(value)) {
		throw new TemplateError(TEMPLATE_VALUE, 'the image marker needs a file', node);
	}

	const { width, height, line, column } = node;
	const source = scope.image?.({ id: value, width, height, line, column }) ?? '';

	if (source === '') return nothing;

	// An inline style, because theme rules such as `img { height: auto }` override the
	// attributes. Both sides make a box the image fits inside; no side keeps it on the page.
	const size = width === null && height === null
		? 'max-width:100%'
		: `width:${width === null ? 'auto' : `${width}px`};height:${height === null ? 'auto' : `${height}px`}` +
			(width !== null && height !== null ? ';object-fit:contain' : '');

	const data = escapeHtml(source);

	return { element: `<img class="pdf-image" src="${data}" alt="${escapeHtml(node.alt)}" style="${size}">`, data: data.length };
}

/** The one fixed decorative logo element; its source is escaped like any attribute. */
function renderLogo(logo: string | null): string {
	if (logo === null) return '';

	return `<img class="pdf-logo" src="${escapeHtml(logo)}" alt="">`;
}

function printValue(value: unknown, position: TemplatePosition): string {
	if (value === null) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);

	throw new TemplateError(TEMPLATE_VALUE, 'a marker cannot print a list or an object', position);
}

function unavailable(block: number | null, position: TemplatePosition): TemplateError {
	const message = block === null ? 'field not available' : `field not available in block ${block}`;

	return new TemplateError(TEMPLATE_VALUE, message, position);
}

/** A hex color, a number with an optional unit, or a plain word; spaces and commas may separate them. */
const CSS_TOKEN = /^(?:#[0-9a-f]{3,8}|[+-]?(?:\d+|\d*\.\d+)(?:%|[a-z]+)?|-?[a-z][a-z0-9-]*)$/i;
const CSS_COLOR = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([0-9a-z.%, /+-]*\)$/i;

/** Whether a value written in CSS code stays inside the declaration or selector around it. */
function staysInCssCode(value: string): boolean {
	if (/[{};<>\\`@\n\r\f]|\/\*|\*\//.test(value)) return false;

	const open: string[] = [];

	// One pass over the quotes and brackets, so a deeply nested value costs its length.
	for (const [mark] of value.replace(/"[^"]*"|'[^']*'/g, '').matchAll(/["'()[\]]/g)) {
		if (mark === '(' || mark === '[') open.push(mark);
		else if (open.pop() !== (mark === ')' ? '(' : mark === ']' ? '[' : null)) return false;
	}

	return open.length === 0;
}

/**
 * A value inside `<style>` (S3). In CSS code it prints as written when it cannot break
 * out. In a string or comment only colors, lengths and words do. Anything else has every
 * ASCII punctuation and space written as a CSS hex escape, which reads back as the same
 * text in a string and is inert everywhere else.
 */
function escapeCss(value: string, code: boolean): string {
	if (code && staysInCssCode(value)) return value;
	if (CSS_COLOR.test(value) || value.split(/, *| +/).every((token) => CSS_TOKEN.test(token))) return value;

	return value.replace(/[\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `);
}

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
};

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => ESCAPES[char]);
}
