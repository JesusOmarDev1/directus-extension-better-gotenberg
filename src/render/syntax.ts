import { TemplateError, TEMPLATE_SYNTAX } from './errors.ts';
import type { TemplatePosition } from './errors.ts';
import { CALCULATION, parseCalculation, rowName, splitPath } from './expression.ts';
import type { Expression } from './expression.ts';
import { closingParen, conditionEnd, decodeEntities, parseCondition, parseFilter } from './conditions.ts';
import { isHelper, parseHelper } from './format.ts';
import type { Format } from './format.ts';
import type { Condition } from './conditions.ts';

/**
 * The approved marker contract:
 *
 * - `{{ $field }}` reads the selected record; a dot walks into nested values.
 * - `{{ @item.field }}` reads the related item of the enclosing `#each` body.
 * - `{{money $total "MXN"}}`, `{{money $total $currency}}` and the other helpers of `format.ts` print a formatted value
 *   in text positions; the list is closed (S7).
 * - `{{ ($a + $b) }}`, `{{round($a, 2)}}`, `{{sum($lines, qty * price)}}` and `{{count $lines}}` calculate
 *   (see `expression.ts`), in text positions only (S9).
 * - `{{#if <condition>}}…{{else}}…{{/if}}` (see `conditions.ts`) and `{{#each <path>}}…{{else}}…{{/each}}`.
 * - Loops nest one level; inside the inner loop `@item` is the innermost element.
 * - `where(<condition>)` and `sort(name, -other)` on a loop choose and order its rows (S10);
 *   there, a bare name is a field of the row and `@item` is the enclosing loop's row.
 * - `{{#each <path> padTo=N}}` pairs with `{{blank}}`: the blank branch renders
 *   `N - items` times after the real rows, and never truncates a real item.
 * - `{{label $status}}` and `{{badge $status}}` print the text of the field's choice, in
 *   text positions only (S13).
 * - `{{logo}}` is the template logo marker: it renders only in text positions, never
 *   inside HTML attributes, and renders empty when the template has no logo (S2).
 * - `{{image $photo width=200 height=100 alt="…"}}` prints a Directus Files image, in text
 *   positions only; the file is a field or a quoted file id (S11).
 *
 * Parsing never touches a record, so structural diagnostics are raised before any
 * field is read.
 */
export type ValuePath = {
	/** `row`: a bare name inside `where`, a field of the row being tested. */
	scope: 'root' | 'item' | 'row';
	segments: string[];
};

export type SortKey = { segments: string[]; descending: boolean };

/** `opensMarker`: the text ends in a `<` that a marker or block follows, so it prints as `&lt;`. */
export type TextNode = { kind: 'text'; value: string; opensMarker?: true };

export type ValueNode = {
	kind: 'value';
	/** A path to print, or a calculation. */
	expression: Expression;
	/** Inside `<style>` (S3): CSS code, or `text` for a CSS string or comment; `null` outside. */
	css: 'code' | 'text' | null;
	/** The helper that formats the value, or `null` to print it as stored. */
	format: Format | null;
	line: number;
	column: number;
};

export type LabelNode = {
	kind: 'label';
	/** `{{badge}}` wraps each value in its badge element. */
	badge: boolean;
	path: ValuePath;
	line: number;
	column: number;
};

export type BlankNode = { kind: 'blank' };

export type LogoNode = { kind: 'logo' };

export type ImageNode = {
	kind: 'image';
	/** The field that names the file, or a fixed file id. */
	source: { path: ValuePath } | { id: string };
	/** CSS pixels of the box the image is shown in; `null` when not given. */
	width: number | null;
	height: number | null;
	alt: string;
	line: number;
	column: number;
};

export type IfNode = {
	kind: 'if';
	condition: Condition;
	/** 1-based number of the block in source order, counting every block. */
	block: number;
	line: number;
	column: number;
	consequent: TemplateNode[];
	alternate: TemplateNode[] | null;
};

export type EachNode = {
	kind: 'each';
	path: ValuePath;
	block: number;
	line: number;
	column: number;
	padTo: number | null;
	where: Condition | null;
	sort: SortKey[] | null;
	body: TemplateNode[];
	blank: TemplateNode[] | null;
	alternate: TemplateNode[] | null;
};

export type TemplateNode = TextNode | ValueNode | LabelNode | BlankNode | LogoNode | ImageNode | IfNode | EachNode;

type BlockNode = IfNode | EachNode;

type Frame = {
	node: BlockNode;
	/** The node list that new markers are appended to: body, blank or alternate. */
	target: TemplateNode[];
	offset: number;
	/** Whether the block opened inside a `<style>` element; it must stay on that side. */
	inStyle: boolean;
};

/** `<style` or `</style` as a whole tag name, matched at one position. */
const STYLE_OPEN = /<style(?=[\s/>])/iy;
const STYLE_CLOSE = /<\/style(?=[\s/>])/iy;

/** A path segment is any run of characters that is not structural syntax. */
const SEGMENT = /^[^.#/@${}=<>"'\s]+$/;

const PAD_TO = /^padTo=(\d+)$/;

/** A `where(` or `sort(` opening, or any other word, as the next loop option. */
const EACH_OPTION = /\s*(?:(where|sort)\s*\(|(\S+))/y;

/** The largest padding a template may request, inclusive. */
const MAX_PAD_TO = 1000;

const ITEM = '@item';

/** A Directus file id. */
export const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `name=value`, a quoted string, or a run of anything else. */
const IMAGE_ARGUMENT = /\s*(?:(\w+)=("[^"]*"|'[^']*'|[^\s"']+)|("[^"]*"|'[^']*')|([^\s"']+))/y;

/** The largest width or height of an image, in CSS pixels, inclusive. */
const MAX_IMAGE_DIMENSION = 2000;

export function parseTemplate(source: string): TemplateNode[] {
	const nodes: TemplateNode[] = [];
	const stack: Frame[] = [];
	let blockCount = 0;
	let current = nodes;
	let cursor = 0;
	let textStart = 0;
	let inTag = false;
	let quote: string | null = null;
	let inStyle = false;
	let opensStyle = false;
	let commentEnd = 0;
	// <textarea> and <title> hold text, where `<!--` opens no comment.
	let textEnd = 0;
	// The open CSS string's quote or `/*` inside the current <style>, `null` in code.
	let cssText: string | null = null;
	const lineStarts = [0];
	// Where the next closing tag of each text element is, so unclosed ones are not searched again.
	const closes = { textarea: -1, title: -1 };

	for (let at = source.indexOf('\n'); at !== -1; at = source.indexOf('\n', at + 1)) lineStarts.push(at + 1);

	// A binary search, so a template full of markers is still parsed in linear time (S20).
	const positionAt = (index: number): TemplatePosition => {
		let low = 0;
		let high = lineStarts.length - 1;

		while (low < high) {
			const middle = (low + high + 1) >> 1;

			if (lineStarts[middle] <= index) low = middle;
			else high = middle - 1;
		}

		return { line: low + 1, column: index - lineStarts[low] + 1 };
	};

	const startsAt = (pattern: RegExp, index: number): boolean => {
		pattern.lastIndex = index;

		return pattern.test(source);
	};

	// The escaping of a value is fixed by its position in the source, so a block that
	// opens or closes a <style> element would make it wrong on one of its branches.
	const requireSameContext = (frame: Frame, position: TemplatePosition): void => {
		if (frame.inStyle !== inStyle) {
			throw new TemplateError(TEMPLATE_SYNTAX, 'a block cannot open or close a <style> element', position);
		}
	};

	const flushText = (end: number): void => {
		if (end <= textStart) return;

		const node: TextNode = { kind: 'text', value: source.slice(textStart, end) };

		// What follows could complete a tag from a record value. Comments are not excepted:
		// a block can leave the `<!--` out of the output.
		if (!inStyle && node.value.endsWith('<') && source.startsWith('{{', end)) node.opensMarker = true;

		current.push(node);
	};

	const openBlock = (spec: string, offset: number, position: TemplatePosition): void => {
		const [kind, ...args] = spec.split(/\s+/).filter((part) => part.length > 0);

		if (kind === 'if') {
			if (args.length === 0) throw new TemplateError(TEMPLATE_SYNTAX, 'the if block needs a path', position);

			blockCount += 1;
			const node: IfNode = {
				kind: 'if',
				condition: parseCondition(spec.slice(kind.length), (text) => readPath(text, position), position),
				block: blockCount,
				line: position.line,
				column: position.column,
				consequent: [],
				alternate: null,
			};

			current.push(node);
			stack.push({ node, target: node.consequent, offset, inStyle });
			current = node.consequent;
			return;
		}

		if (kind === 'each') {
			if (stack.filter((frame) => frame.node.kind === 'each').length > 1) {
				throw new TemplateError(TEMPLATE_SYNTAX, 'loops nest one level at most', position);
			}

			if (args.length === 0) throw new TemplateError(TEMPLATE_SYNTAX, 'the each block needs a path', position);

			// Entities are decoded only where there is a condition or a sort to read.
			const text = /\b(?:where|sort)\s*\(/.test(spec) ? decodeEntities(spec).trim() : spec;
			const [, list] = /^each\s+(\S+)/.exec(text) as RegExpExecArray;
			const options = readEachOptions(text.slice(text.indexOf(list, kind.length) + list.length), position);

			blockCount += 1;
			const node: EachNode = {
				kind: 'each',
				path: readPath(list, position),
				block: blockCount,
				line: position.line,
				column: position.column,
				...options,
				body: [],
				blank: null,
				alternate: null,
			};

			current.push(node);
			stack.push({ node, target: node.body, offset, inStyle });
			current = node.body;
			return;
		}

		throw new TemplateError(TEMPLATE_SYNTAX, 'unknown block type', position);
	};

	// Read before the loop is on the stack, so `@item` in `where` is the enclosing row.
	const readEachOptions = (text: string, position: TemplatePosition): Pick<EachNode, 'padTo' | 'where' | 'sort'> => {
		const fail = (message: string) => new TemplateError(TEMPLATE_SYNTAX, message, position);
		let padTo: number | null = null;
		let where: Condition | null = null;
		let sort: SortKey[] | null = null;

		for (let at = 0; at < text.length; ) {
			EACH_OPTION.lastIndex = at;
			const match = EACH_OPTION.exec(text) as RegExpExecArray;
			const [, clause, word] = match;

			at = EACH_OPTION.lastIndex;

			if (clause === undefined) {
				const padding = PAD_TO.exec(word);

				if (!padding) throw fail('unknown option in the each block');
				if (padTo !== null) throw fail('duplicate padTo');

				padTo = Number(padding[1]);

				if (!Number.isInteger(padTo) || padTo > MAX_PAD_TO) throw fail('padTo cannot exceed 1000');
				continue;
			}

			const end = closingParen(text, at - 1);

			if (end === -1 || /\S/.test(text[end + 1] ?? '')) throw fail(`unreadable ${clause} in the each block`);
			if ((clause === 'where' ? where : sort) !== null) throw fail(`duplicate ${clause}`);

			const inner = text.slice(at, end);

			at = end + 1;

			if (clause === 'where') where = parseFilter(inner, (path) => readPath(path, position), position);
			else sort = readSortKeys(inner, position);
		}

		return { padTo, where, sort };
	};

	const closeBlock = (kind: string, position: TemplatePosition): void => {
		const frame = stack.pop();

		if (!frame) throw new TemplateError(TEMPLATE_SYNTAX, 'block closed without being opened', position);
		if (frame.node.kind !== kind) throw new TemplateError(TEMPLATE_SYNTAX, 'block closed with the wrong marker', position);
		requireSameContext(frame, position);

		if (frame.node.kind === 'each' && frame.node.padTo !== null && frame.node.blank === null) {
			throw new TemplateError(TEMPLATE_SYNTAX, 'padTo without a {{blank}} branch in the loop', {
				line: frame.node.line,
				column: frame.node.column,
			});
		}

		current = stack.length === 0 ? nodes : stack[stack.length - 1].target;
	};

	const startElse = (position: TemplatePosition): void => {
		const frame = stack[stack.length - 1] as Frame | undefined;

		if (!frame) throw new TemplateError(TEMPLATE_SYNTAX, 'else outside a block', position);
		if (frame.node.alternate !== null) throw new TemplateError(TEMPLATE_SYNTAX, 'duplicate else', position);
		requireSameContext(frame, position);

		frame.node.alternate = [];
		frame.target = frame.node.alternate;
		current = frame.target;
	};

	const startBlank = (position: TemplatePosition): void => {
		const frame = stack[stack.length - 1] as Frame | undefined;
		const node = frame ? frame.node : null;

		if (!frame || node === null || node.kind !== 'each' || node.padTo === null) {
			throw new TemplateError(TEMPLATE_SYNTAX, '{{blank}} outside a loop with padding', position);
		}

		if (node.blank !== null) throw new TemplateError(TEMPLATE_SYNTAX, 'duplicate blank in the loop', position);
		requireSameContext(frame, position);

		node.blank = [];
		frame.target = node.blank;
		current = node.blank;
	};

	/**
	 * `@item` only exists in the real branch of a loop: not in its `else` branch and
	 * not in its padded blank branch, so it is rejected before data is read.
	 */
	const requireItem = (position: TemplatePosition): void => {
		let loop: Frame | undefined;

		for (let index = stack.length - 1; index >= 0; index -= 1) {
			if (stack[index].node.kind === 'each') {
				loop = stack[index];
				break;
			}
		}

		if (!loop) throw new TemplateError(TEMPLATE_SYNTAX, '@item outside a loop', position);

		const node = loop.node;

		if (node.kind !== 'each') return;
		if (node.blank !== null && loop.target === node.blank) {
			throw new TemplateError(TEMPLATE_SYNTAX, '@item is not available in the blank branch', position);
		}

		if (node.alternate !== null && loop.target === node.alternate) {
			throw new TemplateError(TEMPLATE_SYNTAX, '@item is not available in the else branch', position);
		}
	};

	const readPath = (text: string, position: TemplatePosition): ValuePath => {
		if (text === ITEM || text.startsWith(`${ITEM}.`)) {
			requireItem(position);

			return { scope: 'item', segments: readSegments(text.slice(ITEM.length), true, position) };
		}

		if (text.startsWith('$')) {
			const segments = readSegments(text.slice(1), false, position);

			if (segments.length === 0) throw new TemplateError(TEMPLATE_SYNTAX, 'field marker without a name', position);

			return { scope: 'root', segments };
		}

		throw new TemplateError(TEMPLATE_SYNTAX, 'unknown marker', position);
	};

	const requireOutsideStyle = (what: string, position: TemplatePosition): void => {
		if (inStyle) throw new TemplateError(TEMPLATE_SYNTAX, `${what} is not allowed inside <style>`, position);
	};

	const parseImage = (text: string, position: TemplatePosition): ImageNode => {
		const fail = (message: string) => new TemplateError(TEMPLATE_SYNTAX, message, position);
		const node: ImageNode = { kind: 'image', source: { id: '' }, width: null, height: null, alt: '', ...position };
		const seen = new Set<string>();
		let first = true;

		for (IMAGE_ARGUMENT.lastIndex = 0; IMAGE_ARGUMENT.lastIndex < text.length; first = false) {
			const match = IMAGE_ARGUMENT.exec(text);

			if (!match) throw fail('unreadable image arguments');

			const [, name, value, quoted, word] = match;

			if (first) {
				if (word !== undefined) node.source = { path: readPath(word, position) };
				else if (quoted !== undefined && FILE_ID.test(quoted.slice(1, -1))) node.source = { id: quoted.slice(1, -1) };
				else throw fail('image needs a field or a quoted file id');

				continue;
			}

			if (name === undefined || seen.has(name)) throw fail('image takes width, height and alt once each');

			seen.add(name);

			if (name === 'alt') {
				if (!/^["']/.test(value)) throw fail('the image alt text is quoted');

				node.alt = value.slice(1, -1);
			} else if (name === 'width' || name === 'height') {
				const pixels = /^\d+$/.test(value) ? Number(value) : 0;

				if (pixels < 1 || pixels > MAX_IMAGE_DIMENSION) {
					throw fail(`an image ${name} is a whole number from 1 to ${MAX_IMAGE_DIMENSION}`);
				}

				node[name] = pixels;
			} else throw fail('image takes width, height and alt once each');
		}

		return node;
	};

	const handleMarker = (raw: string, offset: number): void => {
		const marker = raw.trim();
		const position = positionAt(offset);

		if (marker === '') throw new TemplateError(TEMPLATE_SYNTAX, 'empty marker', position);

		if (marker.startsWith('#')) {
			openBlock(marker.slice(1).trim(), offset, position);
			return;
		}

		if (marker.startsWith('/')) {
			closeBlock(marker.slice(1).trim(), position);
			return;
		}

		if (marker === 'else') {
			startElse(position);
			return;
		}

		if (marker === 'blank') {
			startBlank(position);
			return;
		}

		CALCULATION.lastIndex = 0;

		if (CALCULATION.test(marker)) {
			requireOutsideStyle('a calculation', position);

			const text = decodeEntities(marker);
			const { expression, end } = parseCalculation(text, 0, (path) => readPath(path, position), position);

			if (end !== text.length) throw new TemplateError(TEMPLATE_SYNTAX, 'unreadable calculation', position);

			current.push({ kind: 'value', expression, css: null, format: null, line: position.line, column: position.column });
			return;
		}

		if (marker === 'logo') {
			if (inStyle) throw new TemplateError(TEMPLATE_SYNTAX, 'the logo is not allowed inside <style>', position);

			current.push({ kind: 'logo' });
			return;
		}

		const call = /^([A-Za-z_][\w-]*)(?:\s+([\s\S]*))?$/.exec(marker);

		if (call?.[2] !== undefined && call[1] === 'count') {
			requireOutsideStyle('a calculation', position);

			const list = readPath(decodeEntities(call[2]).trim(), position);
			const expression: Expression = { kind: 'aggregate', name: 'count', list, where: null, term: null };

			current.push({ kind: 'value', expression, css: null, format: null, line: position.line, column: position.column });
			return;
		}

		if (call?.[2] !== undefined && call[1] === 'image') {
			requireOutsideStyle('an image', position);
			current.push(parseImage(decodeEntities(call[2]).trim(), position));
			return;
		}

		if (call?.[2] !== undefined && (call[1] === 'label' || call[1] === 'badge')) {
			requireOutsideStyle('a label', position);

			const path = readPath(decodeEntities(call[2]).trim(), position);

			current.push({ kind: 'label', badge: call[1] === 'badge', path, ...position });
			return;
		}

		// A helper name on its own is an unknown marker, as before the helpers existed.
		if (call?.[2] !== undefined && isHelper(call[1])) {
			requireOutsideStyle('a format helper', position);

			const { value, format } = parseHelper(call[1], decodeEntities(call[2]), (path) => readPath(path, position), position);

			current.push({ kind: 'value', expression: value, css: null, format, line: position.line, column: position.column });
			return;
		}

		if (call?.[1] === 'round' && call[2] !== undefined) {
			throw new TemplateError(TEMPLATE_SYNTAX, 'round is written round(calculation, decimals)', position);
		}

		if (call?.[2] !== undefined) throw new TemplateError(TEMPLATE_SYNTAX, 'unknown helper', position);

		current.push({
			kind: 'value',
			expression: { kind: 'path', path: readPath(marker, position) },
			css: inStyle ? (cssText === null ? 'code' : 'text') : null,
			format: null,
			line: position.line,
			column: position.column,
		});
	};

	while (cursor < source.length) {
		const char = source[cursor];

		if (inTag) {
			// Checked before quoting so a marker is rejected inside a quoted value too.
			if (char === '{' && source[cursor + 1] === '{') {
				throw new TemplateError(
					TEMPLATE_SYNTAX,
					'markers are not allowed inside HTML attributes',
					positionAt(cursor),
				);
			}

			if (quote !== null) {
				if (char === quote) quote = null;
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === '>') {
				inTag = false;
				inStyle = opensStyle;
				cssText = null;
				opensStyle = false;
			}

			cursor += 1;
			continue;
		}

		if (char === '{' && source[cursor + 1] === '{') {
			flushText(cursor);

			// A quoted `}}` in a condition or a `where` does not end its marker.
			const condition = /\s*#\s*(?:if|each)\s/y;
			condition.lastIndex = cursor + 2;
			const first = source.indexOf('}}', cursor + 2);
			const quoting = condition.test(source) || /\bwhere\s*\(/.test(source.slice(cursor + 2, first));
			const close = quoting ? conditionEnd(source, cursor + 2) : first;

			if (close === -1) throw new TemplateError(TEMPLATE_SYNTAX, 'unclosed marker', positionAt(cursor));

			handleMarker(source.slice(cursor + 2, close), cursor);
			textStart = close + 2;
			cursor = close + 2;
			continue;
		}

		if (inStyle && char !== '<') {
			const next = source[cursor + 1];

			if (cssText === '/*') {
				if (char === '*' && next === '/') {
					cssText = null;
					cursor += 1;
				}
			} else if (char === '\\') {
				// An escaped character; a marker or a tag after the backslash is still read.
				if (next !== '{' && next !== '<') cursor += next === '\r' && source[cursor + 2] === '\n' ? 2 : 1;
			} else if (cssText !== null) {
				// An unescaped newline ends a CSS string too.
				if (char === cssText || /[\n\r\f]/.test(char)) cssText = null;
			} else if (char === '"' || char === "'") {
				cssText = char;
			} else if (char === '/' && next === '*') {
				cssText = '/*';
				cursor += 1;
			}
		}

		// Markup inside a comment is inert: its quotes open nothing and it opens no <style>.
		if (char === '<' && cursor >= commentEnd) {
			if (inStyle) {
				// A style element is raw text: only its own end tag is markup.
				if (startsAt(STYLE_CLOSE, cursor)) {
					inStyle = false;
					inTag = true;
				}
			} else if (cursor >= textEnd && source.startsWith('<!--', cursor)) {
				commentEnd = commentEndAt(source, cursor);
			} else if (isTagStart(source[cursor + 1])) {
				inTag = true;
				opensStyle = startsAt(STYLE_OPEN, cursor);
				textEnd = Math.max(textEnd, textElementEnd(source, cursor, closes));
			}
		}

		cursor += 1;
	}

	flushText(source.length);

	const unclosed = stack[stack.length - 1] as Frame | undefined;

	if (unclosed) {
		throw new TemplateError(TEMPLATE_SYNTAX, 'unclosed block', positionAt(unclosed.offset));
	}

	return nodes;
}

/** The index after the comment opened at `start`; `<!-->` and `<!--->` are complete comments. */
function commentEndAt(source: string, start: number): number {
	const close = /<!--(?:-?>|[\s\S]*?--!?>)/y;
	close.lastIndex = start;

	return close.test(source) ? close.lastIndex : source.length;
}

/**
 * Where the text of a `<textarea>` or `<title>` opened at `start` ends; 0 for any other tag.
 * Calls come with a growing `start`, so a closing tag found beyond it is still the next one.
 */
function textElementEnd(source: string, start: number, closes: { textarea: number; title: number }): number {
	const open = /<(textarea|title)(?=[\s/>])/iy;
	open.lastIndex = start;
	const name = open.exec(source)?.[1].toLowerCase() as 'textarea' | 'title' | undefined;
	if (name === undefined) return 0;

	if (closes[name] < start) {
		const close = new RegExp(`</${name}(?=[\\s/>])`, 'ig');
		close.lastIndex = start;
		closes[name] = close.exec(source)?.index ?? source.length;
	}

	return closes[name];
}

/** `<` starts a tag only when a name follows, so `2 < 3` stays text. */
function isTagStart(char: string | undefined): boolean {
	return char !== undefined && /[A-Za-z!/?]/.test(char);
}

/** `sort(name, -amount)`: row fields, a leading `-` for descending. */
function readSortKeys(source: string, position: TemplatePosition): SortKey[] {
	return source.split(',').map((part) => {
		const key = part.trim();
		const descending = key.startsWith('-');
		const segments = rowName(descending ? key.slice(1) : key, position);

		if (segments === null) throw new TemplateError(TEMPLATE_SYNTAX, 'sort needs field names', position);

		return { segments, descending };
	});
}

function readSegments(rest: string, dotted: boolean, position: TemplatePosition): string[] {
	if (rest === '') return [];

	if (dotted) {
		if (!rest.startsWith('.')) throw new TemplateError(TEMPLATE_SYNTAX, 'unknown marker', position);
		rest = rest.slice(1);
	}

	const segments = splitPath(rest, position);

	for (const segment of segments) {
		if (!SEGMENT.test(segment)) throw new TemplateError(TEMPLATE_SYNTAX, 'unknown marker', position);
	}

	return segments;
}
