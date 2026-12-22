import { TemplateError, TEMPLATE_VALUE } from './errors.ts';
import type { TemplatePosition } from './errors.ts';
import { parseTemplate } from './syntax.ts';
import type { EachNode, TemplateNode, ValuePath } from './syntax.ts';

/** The record a template is rendered with, as read through the request accountability. */
export type TemplateRecord = Record<string, unknown>;

/** Parsed template nodes that can render any number of records (S29). */
export type CompiledTemplate = readonly TemplateNode[];

/**
 * Request-level values the template may render beside the record (S2).
 *
 * `logo` is the already validated data URI the document composition accepts; the
 * renderer never reads a file and only writes the fixed decorative logo element.
 */
export type RenderOptions = {
	logo?: string | null;
};

type Scope = {
	record: TemplateRecord;
	item: unknown;
	hasItem: boolean;
	logo: string | null;
	/** Innermost source block, or `null` outside every block. */
	block: number | null;
};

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

	return renderNodes(nodes, { record, item: null, hasItem: false, logo, block: null });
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

	for (const node of nodes) {
		switch (node.kind) {
			case 'text':
				html += node.value;
				break;

			case 'value':
				html += escapeHtml(printValue(resolveValue(node.path, scope, node), node));
				break;

			case 'blank':
				// Blank rows only render through the padded branch of an `#each`.
				break;

			case 'logo':
				html += renderLogo(scope.logo);
				break;

			case 'if': {
				const inner: Scope = { ...scope, block: node.block };
				const branch = isPresent(resolveValue(node.path, inner, node)) ? node.consequent : (node.alternate ?? []);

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
	const inner: Scope = { ...scope, block: node.block };
	const collection = resolveValue(node.path, inner, node);

	if (!Array.isArray(collection)) throw new TemplateError(TEMPLATE_VALUE, 'the loop expects a list', node);

	if (collection.length === 0) {
		if (node.alternate !== null) return renderNodes(node.alternate, { ...inner, item: null, hasItem: false });

		return renderBlank(node, inner, node.padTo ?? 0);
	}

	let html = '';

	for (const item of collection) {
		html += renderNodes(node.body, { ...inner, item, hasItem: true });
	}

	if (node.padTo !== null) html += renderBlank(node, inner, Math.max(0, node.padTo - collection.length));

	return html;
}

function renderBlank(node: EachNode, scope: Scope, count: number): string {
	if (node.blank === null) return '';

	let html = '';

	for (let index = 0; index < count; index += 1) {
		html += renderNodes(node.blank, { ...scope, item: null, hasItem: false });
	}

	return html;
}

function resolveValue(path: ValuePath, scope: Scope, position: TemplatePosition): unknown {
	if (path.scope === 'item' && !scope.hasItem) throw unavailable(scope.block, position);

	let value: unknown = path.scope === 'item' ? scope.item : scope.record;

	for (const segment of path.segments) {
		if (value === null || typeof value !== 'object') throw unavailable(scope.block, position);

		const container = value as Record<string, unknown>;

		if (!Object.hasOwn(container, segment) || container[segment] === undefined) {
			throw unavailable(scope.block, position);
		}

		value = container[segment];
	}

	return value;
}

/** The presence list of the approved contract. */
function isPresent(value: unknown): boolean {
	if (value === null || value === undefined || value === false || value === '') return false;
	if (typeof value === 'string') return value.trim() !== '';
	if (Array.isArray(value)) return value.length > 0;

	return true;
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
