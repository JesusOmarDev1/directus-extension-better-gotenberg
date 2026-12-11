import { TemplateError, TEMPLATE_SYNTAX } from './errors.ts';
import type { TemplatePosition } from './errors.ts';

/**
 * The approved marker contract:
 *
 * - `{{ $field }}` reads the selected record; a dot walks into nested values.
 * - `{{ @item.field }}` reads the related item of the enclosing `#each` body.
 * - `{{#if <path>}}…{{else}}…{{/if}}` and `{{#each <path>}}…{{else}}…{{/each}}`.
 * - `{{#each <path> padTo=N}}` pairs with `{{blank}}`: the blank branch renders
 *   `N - items` times after the real rows, and never truncates a real item.
 *
 * Parsing never touches a record, so structural diagnostics are raised before any
 * field is read.
 */
export type ValuePath = {
	scope: 'root' | 'item';
	segments: string[];
};

export type TextNode = { kind: 'text'; value: string };

export type ValueNode = {
	kind: 'value';
	path: ValuePath;
	line: number;
	column: number;
};

export type BlankNode = { kind: 'blank' };

export type IfNode = {
	kind: 'if';
	path: ValuePath;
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
	body: TemplateNode[];
	blank: TemplateNode[] | null;
	alternate: TemplateNode[] | null;
};

export type TemplateNode = TextNode | ValueNode | BlankNode | IfNode | EachNode;

type BlockNode = IfNode | EachNode;

type Frame = {
	node: BlockNode;
	/** The node list that new markers are appended to: body, blank or alternate. */
	target: TemplateNode[];
	offset: number;
};

/** A path segment is any run of characters that is not structural syntax. */
const SEGMENT = /^[^.#/@${}=<>"'\s]+$/;

const PAD_TO = /^padTo=(\d+)$/;

const ITEM = '@item';

export function parseTemplate(source: string): TemplateNode[] {
	const nodes: TemplateNode[] = [];
	const stack: Frame[] = [];
	let blockCount = 0;
	let current = nodes;
	let cursor = 0;
	let textStart = 0;
	let inTag = false;
	let quote: string | null = null;

	const flushText = (end: number): void => {
		if (end > textStart) current.push({ kind: 'text', value: source.slice(textStart, end) });
	};

	const openBlock = (spec: string, offset: number, position: TemplatePosition): void => {
		const [kind, ...args] = spec.split(/\s+/).filter((part) => part.length > 0);

		if (kind === 'if') {
			if (args.length !== 1) throw new TemplateError(TEMPLATE_SYNTAX, 'el bloque if necesita una ruta', position);

			blockCount += 1;
			const node: IfNode = {
				kind: 'if',
				path: readPath(args[0], position),
				block: blockCount,
				line: position.line,
				column: position.column,
				consequent: [],
				alternate: null,
			};

			current.push(node);
			stack.push({ node, target: node.consequent, offset });
			current = node.consequent;
			return;
		}

		if (kind === 'each') {
			if (stack.some((frame) => frame.node.kind === 'each')) {
				throw new TemplateError(TEMPLATE_SYNTAX, 'los bucles no se pueden anidar', position);
			}

			if (args.length === 0) throw new TemplateError(TEMPLATE_SYNTAX, 'el bucle each necesita una ruta', position);

			let padTo: number | null = null;

			for (const option of args.slice(1)) {
				const match = PAD_TO.exec(option);

				if (!match) throw new TemplateError(TEMPLATE_SYNTAX, 'opción desconocida en el bloque each', position);
				if (padTo !== null) throw new TemplateError(TEMPLATE_SYNTAX, 'padTo repetido', position);

				padTo = Number(match[1]);
			}

			blockCount += 1;
			const node: EachNode = {
				kind: 'each',
				path: readPath(args[0], position),
				block: blockCount,
				line: position.line,
				column: position.column,
				padTo,
				body: [],
				blank: null,
				alternate: null,
			};

			current.push(node);
			stack.push({ node, target: node.body, offset });
			current = node.body;
			return;
		}

		throw new TemplateError(TEMPLATE_SYNTAX, 'tipo de bloque desconocido', position);
	};

	const closeBlock = (kind: string, position: TemplatePosition): void => {
		const frame = stack.pop();

		if (!frame) throw new TemplateError(TEMPLATE_SYNTAX, 'cierre de bloque sin apertura', position);
		if (frame.node.kind !== kind) throw new TemplateError(TEMPLATE_SYNTAX, 'cierre de bloque incorrecto', position);

		if (frame.node.kind === 'each' && frame.node.padTo !== null && frame.node.blank === null) {
			throw new TemplateError(TEMPLATE_SYNTAX, 'padTo sin {{blank}} en el bucle', {
				line: frame.node.line,
				column: frame.node.column,
			});
		}

		current = stack.length === 0 ? nodes : stack[stack.length - 1].target;
	};

	const startElse = (position: TemplatePosition): void => {
		const frame = stack[stack.length - 1] as Frame | undefined;

		if (!frame) throw new TemplateError(TEMPLATE_SYNTAX, 'else fuera de un bloque', position);
		if (frame.node.alternate !== null) throw new TemplateError(TEMPLATE_SYNTAX, 'else duplicado', position);

		frame.node.alternate = [];
		frame.target = frame.node.alternate;
		current = frame.target;
	};

	const startBlank = (position: TemplatePosition): void => {
		const frame = stack[stack.length - 1] as Frame | undefined;
		const node = frame ? frame.node : null;

		if (!frame || node === null || node.kind !== 'each' || node.padTo === null) {
			throw new TemplateError(TEMPLATE_SYNTAX, '{{blank}} fuera de un bucle con relleno', position);
		}

		if (node.blank !== null) throw new TemplateError(TEMPLATE_SYNTAX, 'blank duplicado en el bucle', position);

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

		if (!loop) throw new TemplateError(TEMPLATE_SYNTAX, '@item fuera de un bucle', position);

		const node = loop.node;

		if (node.kind !== 'each') return;
		if (node.blank !== null && loop.target === node.blank) {
			throw new TemplateError(TEMPLATE_SYNTAX, '@item no disponible en la rama blank', position);
		}

		if (node.alternate !== null && loop.target === node.alternate) {
			throw new TemplateError(TEMPLATE_SYNTAX, '@item no disponible en la rama else', position);
		}
	};

	const readPath = (text: string, position: TemplatePosition): ValuePath => {
		if (text === ITEM || text.startsWith(`${ITEM}.`)) {
			requireItem(position);

			return { scope: 'item', segments: readSegments(text.slice(ITEM.length), true, position) };
		}

		if (text.startsWith('$')) {
			const segments = readSegments(text.slice(1), false, position);

			if (segments.length === 0) throw new TemplateError(TEMPLATE_SYNTAX, 'marcador de campo sin nombre', position);

			return { scope: 'root', segments };
		}

		throw new TemplateError(TEMPLATE_SYNTAX, 'marcador desconocido', position);
	};

	const handleMarker = (raw: string, offset: number): void => {
		const marker = raw.trim();
		const position = positionAt(source, offset);

		if (marker === '') throw new TemplateError(TEMPLATE_SYNTAX, 'marcador vacío', position);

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

		current.push({
			kind: 'value',
			path: readPath(marker, position),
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
					'no se permiten marcadores dentro de atributos HTML',
					positionAt(source, cursor),
				);
			}

			if (quote !== null) {
				if (char === quote) quote = null;
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === '>') {
				inTag = false;
			}

			cursor += 1;
			continue;
		}

		if (char === '{' && source[cursor + 1] === '{') {
			flushText(cursor);

			const close = source.indexOf('}}', cursor + 2);

			if (close === -1) throw new TemplateError(TEMPLATE_SYNTAX, 'marcador sin cerrar', positionAt(source, cursor));

			handleMarker(source.slice(cursor + 2, close), cursor);
			textStart = close + 2;
			cursor = close + 2;
			continue;
		}

		if (char === '<' && isTagStart(source[cursor + 1])) inTag = true;

		cursor += 1;
	}

	flushText(source.length);

	const unclosed = stack[stack.length - 1] as Frame | undefined;

	if (unclosed) {
		throw new TemplateError(TEMPLATE_SYNTAX, 'bloque sin cerrar', positionAt(source, unclosed.offset));
	}

	return nodes;
}

/** `<` starts a tag only when a name follows, so `2 < 3` stays text. */
function isTagStart(char: string | undefined): boolean {
	return char !== undefined && /[A-Za-z!/?]/.test(char);
}

function readSegments(rest: string, dotted: boolean, position: TemplatePosition): string[] {
	if (rest === '') return [];

	if (dotted) {
		if (!rest.startsWith('.')) throw new TemplateError(TEMPLATE_SYNTAX, 'marcador desconocido', position);
		rest = rest.slice(1);
	}

	const segments = rest.split('.');

	for (const segment of segments) {
		if (!SEGMENT.test(segment)) throw new TemplateError(TEMPLATE_SYNTAX, 'marcador desconocido', position);
	}

	return segments;
}

function positionAt(source: string, index: number): TemplatePosition {
	let line = 1;
	let column = 1;

	for (let cursor = 0; cursor < index; cursor += 1) {
		if (source[cursor] === '\n') {
			line += 1;
			column = 1;
		} else {
			column += 1;
		}
	}

	return { line, column };
}
