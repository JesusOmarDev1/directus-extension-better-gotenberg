/**
 * Renderer string-based for the approved template contract:
 * `{{ $path }}` values, `{{#if $path}}…{{else}}…{{/if}}` conditional blocks,
 * and `{{#each $path [padTo=4]}}…{{blank}}…{{/each}}` loops.
 *
 * The template is treated as source text. Markers are located by offset and
 * the document is composed from the original character ranges: no HTML parser
 * rewrites the author's structure before binding data.
 */

export class TemplateSyntaxError extends Error {
	/**
	 * @param {string} message user-facing message
	 * @param {{ line: number, column: number, snippet: string }} position
	 */
	constructor(message, position) {
		super(message);
		this.name = 'TemplateSyntaxError';
		this.position = position;
	}
}

/** Escape field output as text; field content never becomes markup. */
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(value) {
	return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function locate(source, offset) {
	const before = source.slice(0, offset);
	const line = before.split('\n').length;
	const column = offset - (before.lastIndexOf('\n') + 1) + 1;
	const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
	const lineEnd = source.indexOf('\n', offset);
	return { line, column, snippet: source.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim() };
}

const MARKER = /\{\{([\s\S]*?)\}\}/g;

/** Read every marker with its source range, in document order. */
function scanMarkers(source) {
	const markers = [];
	for (const match of source.matchAll(MARKER)) {
		markers.push({ start: match.index, end: match.index + match[0].length, content: match[1] });
	}
	return markers;
}

/** Markers are only valid in element content, never inside a tag's attributes. */
function assertMarkersInContent(source, markers) {
	let inTag = false;
	let scan = 0;
	for (const marker of markers) {
		for (let i = scan; i < marker.start; i++) {
			if (source[i] === '<') inTag = true;
			else if (source[i] === '>') inTag = false;
		}
		if (inTag) {
			throw new TemplateSyntaxError(
				'Los marcadores sólo pueden usarse en el contenido de un elemento, no en sus atributos.',
				locate(source, marker.start),
			);
		}
		scan = marker.end;
	}
}

/**
 * Classify markers without interpreting data. Kinds: `value`, `if-open`,
 * `each-open`, `else`, `blank`, `close`. Property access starts with `$`;
 * unratified date/image markers, stray `@item`, or unknown content raise
 * before any data is touched.
 */
function classifyMarkers(source, markers) {
	return markers.map((marker) => {
		const content = marker.content.trim();
		const indexed = { ...marker, content, kind: null, argument: null, argument2: null };

		if (content.startsWith('#if')) {
			indexed.kind = 'if-open';
			indexed.argument = content.slice(3).trim();
			const path = indexed.argument.replace(/\{\{|\}\}/g, '').trim();
			if (path !== indexed.argument || !indexed.argument.startsWith('$')) {
				throw new TemplateSyntaxError(
					`La condición de un bloque #if debe usar una ruta del registro con $: se recibió "${indexed.argument}".`,
					locate(source, marker.start),
				);
			}
		} else if (content.startsWith('#each')) {
			const rest = content.slice(5).trim();
			const parts = rest.match(/^(?<path>\$\S+)(?:\s+padTo=(?<pad>4))?$/);
			if (!parts) {
				throw new TemplateSyntaxError(
					'Cada bloque #each debe repetir una ruta del registro con $ y puede declarar padTo=4.',
					locate(source, marker.start),
				);
			}
			indexed.kind = 'each-open';
			indexed.argument = parts.groups.path;
			indexed.argument2 = parts.groups.pad ? Number(parts.groups.pad) : null;
		} else if (content === 'else') {
			indexed.kind = 'else';
		} else if (content === 'blank') {
			indexed.kind = 'blank';
		} else if (content.startsWith('/')) {
			const expected = content.slice(1).trim();
			if (expected !== 'if' && expected !== 'each') {
				throw new TemplateSyntaxError(
					`El cierre {{/${expected}}} no corresponde a un bloque abierto conocido.`,
					locate(source, marker.start),
				);
			}
			indexed.kind = 'close';
			indexed.argument = expected;
		} else if (content.startsWith('$')) {
			indexed.kind = 'value';
		} else if (/^(date|image):/.test(content)) {
			throw new TemplateSyntaxError(
				'La sintaxis de fechas e imágenes está en revisión y todavía no está ratificada.',
				locate(source, marker.start),
			);
		} else if (content.startsWith('@item')) {
			throw new TemplateSyntaxError(
				'@item sólo tiene significado dentro del cuerpo real de un bloque #each.',
				locate(source, marker.start),
			);
		} else {
			throw new TemplateSyntaxError(
				`Marcador no reconocido: "${content}". Los valores imprimen rutas del registro con $.`,
				locate(source, marker.start),
			);
		}
		return indexed;
	});
}

/** Pair open/else/close markers into a tree with plain stack scanning. */
function buildBlockTree(source, classified) {
	const root = { op: 'if', path: '', markerIndex: -1, then: [], otherwise: null };
	const stack = [{ kind: 'root', node: root, openIndex: -1, elseSeen: true }];
	const branch = (frame) => (frame.kind === 'root' || !frame.elseSeen ? frame.node.then : frame.node.otherwise);

	for (let index = 0; index < classified.length; index++) {
		const marker = classified[index];
		const frame = stack[stack.length - 1];

		if (marker.kind === 'value') {
			branch(frame).push({ op: 'value', path: marker.content.slice(1).trim(), markerIndex: index, start: marker.start, end: marker.end });
		} else if (marker.kind === 'if-open' || marker.kind === 'each-open') {
			const child = marker.kind === 'if-open'
				? { op: 'if', path: marker.argument.slice(1).trim(), markerIndex: index, start: marker.start, markerEnd: marker.end, then: [], otherwise: null, elseStart: null, elseEnd: null, closeStart: null }
				: { op: 'each', path: marker.argument, padTo: marker.argument2, markerIndex: index, start: marker.start, markerEnd: marker.end, then: [], closeStart: null };
			branch(frame).push(child);
			stack.push({ kind: marker.kind === 'if-open' ? 'if' : 'each', node: child, openIndex: index, elseSeen: false, elseIndex: null, elseNode: null });
		} else if (marker.kind === 'else') {
			if (frame.kind === 'root') throw new TemplateSyntaxError('{{else}} sólo tiene significado dentro de un bloque.', locate(source, marker.start));
			if (frame.elseSeen) throw new TemplateSyntaxError(`Un bloque sólo admite una rama {{else}}; la primera quedó en la línea ${locate(source, classified[frame.openIndex].start).line}.`, locate(source, marker.start));
			frame.elseSeen = true;
			frame.elseIndex = index;
			frame.node.otherwise = [];
		} else if (marker.kind === 'blank') {
			throw new TemplateSyntaxError('{{blank}} sólo tiene significado como rama de relleno de un bloque #each con padTo=4.', locate(source, marker.start));
		} else if (marker.kind === 'close') {
			if (frame.kind === 'root') throw new TemplateSyntaxError(`Se encontró {{/${marker.argument}}} sin un bloque abierto.`, locate(source, marker.start));
			if (frame.kind !== marker.argument) {
				const opener = locate(source, classified[frame.openIndex].start);
				throw new TemplateSyntaxError(`El cierre {{/${marker.argument}}} no coincide con el bloque abierto en la línea ${opener.line}.`, locate(source, marker.start));
			}
			frame.node.closeStart = marker.start;
			frame.node.closeEnd = marker.end;
			if (frame.kind === 'if') {
				frame.node.elseStart = frame.elseIndex === null ? null : classified[frame.elseIndex].start;
				frame.node.elseEnd = frame.elseIndex === null ? null : classified[frame.elseIndex].end;
			}
			stack.pop();
		}
	}

	if (stack.length > 1) {
		const unclosed = stack[stack.length - 1];
		const opener = locate(source, classified[unclosed.openIndex].start);
		throw new TemplateSyntaxError(`El bloque abierto en la línea ${opener.line} no tiene cierre.`, opener);
	}

	// Root's unconditional region runs through the whole document; place a
	// synthetic close at the end so the walk can slice consistently.
	root.closeStart = source.length;
	return root.then;
}

/** Presence conditions: empty means absent, numeric 0 and `false`-nonlisted values show. */
function presence(value) {
	if (value === null) return false;
	if (typeof value === 'string') return value.trim().length > 0;
	if (Array.isArray(value)) return value.length > 0;
	if (typeof value === 'boolean' && value === false) return false;
	return true;
}

/**
 * Render a template with the caller-resolved context. `record` is the root
 * `$` scope; every value marker in *every* branch is resolved eagerly, so a
 * template cannot hide an unavailable field in a branch the first record
 * would not print. Values are HTML-escaped.
 */
export function render(source, context) {
	const record = context.record;
	const markers = scanMarkers(source);
	const classified = classifyMarkers(source, markers);
	assertMarkersInContent(source, markers);
	const tree = buildBlockTree(source, classified);

	const opens = classified.filter((m) => m.kind === 'if-open' || m.kind === 'each-open');
	const blockIndex = (offset) => opens.filter((m) => m.start < offset).length;

	const ahead = [];
	const collect = (nodes) => {
		for (const node of nodes) {
			ahead.push(node);
			// Recurse into every branch: an unavailable marker must fail even
			// inside a branch the first record does not print.
			if (node.op === 'if') {
				collect(node.then);
				if (node.otherwise) collect(node.otherwise);
			}
		}
	};
	collect(tree);

	const raw = new Map();
	for (const node of ahead) {
		if (node.op === 'each') continue;
		raw.set(node.markerIndex, resolveDollar(record, node.path, source, opens, blockIndex, node.start));
	}
	const conditions = new Map();
	for (const node of ahead) {
		if (node.op !== 'if' || node.markerIndex === -1) continue;
		conditions.set(node.markerIndex, presence(resolveDollar(record, node.path, source, opens, blockIndex, node.start)));
	}
	return walk(source, tree, 0, source.length, raw, conditions);
}

/** Resolve a `$`-path against the root record only; access is caller-granted. */
function resolveDollar(record, path, source, opens, blockIndex, offset) {
	let current = record;
	for (const part of path.split('.')) {
		if (current === null || typeof current !== 'object' || !(part in current) || current[part] === undefined) {
			const nth = blockIndex(offset);
			const where = nth === 0 ? 'en el registro' : `en el registro (revisá el ${nth}-ésimo bloque)`;
			throw new TemplateSyntaxError(`El campo "${path}" no está disponible ${where}.`, locate(source, offset));
		}
		current = current[part];
	}
	return current;
}

/**
 * Compose the output by copying author's text verbatim and replacing only
 * marker ranges. An unchosen branch is skipped in full, literal markup
 * included; nested markers render from their own recorded offsets.
 */
function walk(source, nodes, from, to, raw, conditions) {
	let out = '';
	let cursor = from;

	for (const node of nodes) {
		if (node.op === 'value') {
			out += source.slice(cursor, node.start);
			out += escapeHtml(raw.get(node.markerIndex));
			cursor = node.end;
		} else if (node.op === 'if') {
			// Copy author's text up to the block, keep the chosen branch's
			// literal region between recorded markers, skip the unchosen one.
			out += source.slice(cursor, node.start);
			const bodyEnd = node.elseStart ?? node.closeStart;
			if (conditions.get(node.markerIndex)) {
				out += walk(source, node.then, node.markerEnd, bodyEnd, raw, conditions);
			} else if (node.otherwise) {
				out += walk(source, node.otherwise, node.elseEnd, node.closeStart, raw, conditions);
			}
			cursor = node.closeEnd;
		} else if (node.op === 'each') {
			throw new TemplateSyntaxError('#each está planificado para el próximo corte de implementación.', locate(source, node.markerEnd));
		}
	}

	return out + source.slice(cursor, to);
}
