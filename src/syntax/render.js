/**
 * Renderer string-based for the approved template contract:
 * `{{ $path }}` values, `{{#if $path}}…{{else}}…{{/if}}` conditional blocks,
 * and `{{#each $path}}…{{else}}…{{/each}}` loops. A loop may declare `padTo=4`
 * with a `{{blank}}` branch that repeats until four items are accounted for.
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
	return { line, column, snippet: '' };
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
	let quote = null;
	let scan = 0;
	for (const marker of markers) {
		for (let i = scan; i < marker.start; i++) {
			const char = source[i];
			// A `>` inside a quoted attribute value does not end the tag.
			if (quote) {
				if (char === quote) quote = null;
			} else if (inTag && (char === '"' || char === "'")) quote = char;
			// Text heuristic, not an HTML parser: `<` starts a tag only before a
			// letter, `/`, `!` or `?`, so `a < b` stays text. The real markup
			// check belongs to the later integration sanitizer.
			else if (char === '<' && /[A-Za-z/!?]/.test(source[i + 1] ?? '')) inTag = true;
			else if (char === '>') inTag = false;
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
			if (path !== indexed.argument || (!indexed.argument.startsWith('$') && !indexed.argument.startsWith('@item.'))) {
				throw new TemplateSyntaxError(
					'La condición de un bloque #if debe usar una ruta con $ o @item.',
					locate(source, marker.start),
				);
			}
		} else if (content.startsWith('#each')) {
			const rest = content.slice(5).trim();
			const parts = rest.match(/^(?<path>\$\S+?)(?:\s+padTo=(?<pad>4))?$/);
			if (!parts) {
				if (/^\$\S+\s+padTo=/.test(rest)) {
					throw new TemplateSyntaxError(
						'El relleno de un bloque #each sólo admite la forma exacta padTo=4.',
						locate(source, marker.start),
					);
				}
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
					'El cierre no corresponde a un bloque abierto conocido. Sólo existen #if y #each.',
					locate(source, marker.start),
				);
			}
			indexed.kind = 'close';
			indexed.argument = expected;
		} else if (content.startsWith('$') || content.startsWith('@item.')) {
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
				'Marcador no reconocido. Los valores imprimen rutas del registro con $.',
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
	const branch = (frame) => {
		if (frame.kind === 'root' || (!frame.elseSeen && !frame.blankSeen)) return frame.node.then;
		return frame.blankSeen ? frame.node.blank : frame.node.otherwise;
	};

	for (let index = 0; index < classified.length; index++) {
		const marker = classified[index];
		const frame = stack[stack.length - 1];

		if (marker.kind === 'value') {
			branch(frame).push({ op: 'value', path: marker.content.startsWith('@item.') ? marker.content.slice(6).trim() : marker.content.slice(1).trim(), item: marker.content.startsWith('@item.'), markerIndex: index, start: marker.start, end: marker.end });
		} else if (marker.kind === 'if-open' || marker.kind === 'each-open') {
			if (marker.kind === 'each-open' && stack.some((entry) => entry.kind === 'each')) {
				throw new TemplateSyntaxError('No se permiten bloques #each anidados.', locate(source, marker.start));
			}
			const child = marker.kind === 'if-open'
				? { op: 'if', path: marker.argument.startsWith('@item.') ? marker.argument.slice(6) : marker.argument.slice(1).trim(), item: marker.argument.startsWith('@item.'), markerIndex: index, start: marker.start, markerEnd: marker.end, then: [], otherwise: null, elseStart: null, elseEnd: null, closeStart: null }
				: { op: 'each', path: marker.argument, padTo: marker.argument2, markerIndex: index, start: marker.start, markerEnd: marker.end, then: [], otherwise: null, elseStart: null, elseEnd: null, closeStart: null };
			branch(frame).push(child);
			stack.push({ kind: marker.kind === 'if-open' ? 'if' : 'each', node: child, openIndex: index, elseSeen: false, elseIndex: null, elseNode: null });
		} else if (marker.kind === 'else') {
			if (frame.kind === 'root') throw new TemplateSyntaxError('{{else}} sólo tiene significado dentro de un bloque.', locate(source, marker.start));
			// A padded loop owns its empty state through {{blank}}; {{else}} would
			// duplicate that role, so the two branches are mutually exclusive.
			if (frame.node.padTo) {
				throw new TemplateSyntaxError(
					'Un bloque #each con padTo=4 no admite {{else}}: la rama {{blank}} ocupa el estado vacío.',
					locate(source, marker.start),
				);
			}
			if (frame.elseSeen) throw new TemplateSyntaxError(`Un bloque sólo admite una rama {{else}}; la primera quedó en la línea ${locate(source, classified[frame.openIndex].start).line}.`, locate(source, marker.start));
			frame.elseSeen = true;
			frame.elseIndex = index;
			frame.node.otherwise = [];
			frame.node.elseStart = marker.start;
			frame.node.elseEnd = marker.end;
		} else if (marker.kind === 'blank') {
			if (frame.kind !== 'each' || !frame.node.padTo) {
				throw new TemplateSyntaxError(
					'{{blank}} sólo tiene significado como rama de relleno de un bloque #each con padTo=4.',
					locate(source, marker.start),
				);
			}
			if (frame.blankSeen) {
				throw new TemplateSyntaxError('Un bloque #each sólo admite una rama {{blank}}.', locate(source, marker.start));
			}
			frame.blankSeen = true;
			frame.node.blank = [];
			frame.node.blankStart = marker.start;
			frame.node.blankEnd = marker.end;
		} else if (marker.kind === 'close') {
			if (frame.kind === 'root') throw new TemplateSyntaxError(`Se encontró {{/${marker.argument}}} sin un bloque abierto.`, locate(source, marker.start));
			if (frame.kind !== marker.argument) {
				const opener = locate(source, classified[frame.openIndex].start);
				throw new TemplateSyntaxError(`El cierre {{/${marker.argument}}} no coincide con el bloque abierto en la línea ${opener.line}.`, locate(source, marker.start));
			}
			frame.node.closeStart = marker.start;
			frame.node.closeEnd = marker.end;
			if (frame.kind === 'each' && frame.node.padTo && !frame.blankSeen) {
				throw new TemplateSyntaxError(
					'Un bloque #each con padTo=4 debe declarar su rama {{blank}}.',
					locate(source, classified[frame.openIndex].start),
				);
			}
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
	// Placement wins over classification: an author error inside a tag is
	// always reported as an attribute error, never as an unknown marker.
	assertMarkersInContent(source, markers);
	const classified = classifyMarkers(source, markers);
	const tree = buildBlockTree(source, classified);
	validateItemScope(tree, false, source);

	const opens = classified.filter((m) => m.kind === 'if-open' || m.kind === 'each-open');
	// The containing source block (1-based): an open marker's own block contains it.
	const blockIndex = (offset) => opens.filter((m) => m.start <= offset).length;

	const ahead = [];
	const collect = (nodes) => {
		for (const node of nodes) {
			ahead.push(node);
			// Recurse into every branch: an unavailable marker must fail even
			// inside a branch the first record does not print.
			if (node.op === 'if' || node.op === 'each') {
				collect(node.then);
				if (node.otherwise) collect(node.otherwise);
				if (node.blank) collect(node.blank);
			}
		}
	};
	collect(tree);

	const raw = new Map();
	const lists = new Map();
	for (const node of ahead) {
		if (node.op !== 'each') continue;
		const list = resolveDollar(record, node.path.slice(1), source, opens, blockIndex, node.start);
		if (!Array.isArray(list)) throw new TemplateSyntaxError('El campo solicitado para #each debe ser una lista.', locate(source, node.start));
		lists.set(node.markerIndex, list);
	}
	for (const node of ahead) {
		if (node.op === 'each' || node.item || (node.op === 'if' && node.item)) continue;
		raw.set(node.markerIndex, resolveDollar(record, node.path, source, opens, blockIndex, node.start));
	}
	const conditions = new Map();
	for (const node of ahead) {
		if (node.op === 'if' && !node.item) conditions.set(node.markerIndex, presence(resolveDollar(record, node.path, source, opens, blockIndex, node.start)));
	}
	// Validate item dependencies in both branches before rendering any chosen branch.
	for (const loop of ahead.filter((node) => node.op === 'each')) {
		for (const item of lists.get(loop.markerIndex)) validateItemNodes([...loop.then, ...(loop.otherwise ?? [])], item, source, opens, blockIndex);
	}
	return walk(source, tree, 0, source.length, raw, conditions, lists);
}

function validateItemScope(nodes, inRealLoop, source) {
	for (const node of nodes) {
		if ((node.item || (node.op === 'if' && node.item)) && !inRealLoop) {
			throw new TemplateSyntaxError('@item sólo tiene significado dentro del cuerpo real de un bloque #each.', locate(source, node.start));
		}
		if (node.op === 'if') {
			validateItemScope(node.then, inRealLoop, source);
			if (node.otherwise) validateItemScope(node.otherwise, inRealLoop, source);
		} else if (node.op === 'each') {
			validateItemScope(node.then, true, source);
			if (node.otherwise) validateItemScope(node.otherwise, false, source);
			if (node.blank) validateItemScope(node.blank, false, source);
		}
	}
}

/** Resolve a `$`-path against the root record only; access is caller-granted. */
function resolveDollar(record, path, source, opens, blockIndex, offset) {
	let current = record;
	for (const part of path.split('.')) {
		if (current === null || typeof current !== 'object' || !Object.hasOwn(current, part) || current[part] === undefined) {
			const nth = blockIndex(offset);
			const where = nth === 0 ? '' : `: revisá el ${nth}-ésimo bloque`;
			throw new TemplateSyntaxError(`El campo solicitado no está disponible${where}.`, locate(source, offset));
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
function resolveItem(item, path, source, offset, opens = [], blockIndex = () => 0) {
	let current = item;
	for (const part of path.split('.')) {
		if (current === null || typeof current !== 'object' || !Object.hasOwn(current, part) || current[part] === undefined) {
			const nth = blockIndex(offset);
			const where = nth === 0 ? '' : `: revisá el ${nth}-ésimo bloque`;
			throw new TemplateSyntaxError(`El campo solicitado no está disponible${where}.`, locate(source, offset));
		}
		current = current[part];
	}
	return current;
}

function validateItemNodes(nodes, item, source, opens, blockIndex) {
	for (const node of nodes) {
		if (node.op === 'value' && node.item) resolveItem(item, node.path, source, node.start, opens, blockIndex);
		if (node.op === 'if') {
			if (node.item) resolveItem(item, node.path, source, node.start, opens, blockIndex);
			validateItemNodes(node.then, item, source, opens, blockIndex);
			if (node.otherwise) validateItemNodes(node.otherwise, item, source, opens, blockIndex);
		}
	}
}

function scalar(value, source, offset) {
	if (value === null) return '';
	if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
	throw new TemplateSyntaxError('El campo solicitado no contiene un valor simple.', locate(source, offset));
}

function walk(source, nodes, from, to, raw, conditions, lists, item = null) {
	let out = '';
	let cursor = from;

	for (const node of nodes) {
		if (node.op === 'value') {
			out += source.slice(cursor, node.start);
			out += escapeHtml(scalar(node.item ? resolveItem(item, node.path, source, node.start) : raw.get(node.markerIndex), source, node.start));
			cursor = node.end;
		} else if (node.op === 'if') {
			// Copy author's text up to the block, keep the chosen branch's
			// literal region between recorded markers, skip the unchosen one.
			out += source.slice(cursor, node.start);
			const bodyEnd = node.elseStart ?? node.closeStart;
			const shown = node.item ? presence(resolveItem(item, node.path, source, node.start)) : conditions.get(node.markerIndex);
			if (shown) {
				out += walk(source, node.then, node.markerEnd, bodyEnd, raw, conditions, lists, item);
			} else if (node.otherwise) {
				out += walk(source, node.otherwise, node.elseEnd, node.closeStart, raw, conditions, lists, item);
			}
			cursor = node.closeEnd;
		} else if (node.op === 'each') {
			out += source.slice(cursor, node.start);
			const list = lists.get(node.markerIndex);
			const bodyEnd = node.blankStart ?? node.elseStart ?? node.closeStart;
			if (node.padTo) {
				// Every real item renders; the blank branch fills the remaining
				// item slots, never truncating the list.
				for (const entry of list) out += walk(source, node.then, node.markerEnd, bodyEnd, raw, conditions, lists, entry);
				for (let blankRow = Math.max(0, node.padTo - list.length); blankRow > 0; blankRow--) {
					out += walk(source, node.blank, node.blankEnd, node.closeStart, raw, conditions, lists);
				}
			} else if (list.length) {
				for (const entry of list) out += walk(source, node.then, node.markerEnd, bodyEnd, raw, conditions, lists, entry);
			} else if (node.otherwise) {
				out += walk(source, node.otherwise, node.elseEnd, node.closeStart, raw, conditions, lists);
			}
			cursor = node.closeEnd;
		}
	}

	return out + source.slice(cursor, to);
}
