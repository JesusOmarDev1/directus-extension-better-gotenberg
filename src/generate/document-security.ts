import { defaultTreeAdapter, parseFragment, serialize } from 'parse5';
import * as csstree from 'css-tree';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { templateInvalid } from './diagnostics.ts';
import { MAX_HTML_NODES, MAX_OPEN_ELEMENTS } from '../shared/limits.ts';

/**
 * Parser-backed checks for template markup and CSS.
 *
 * The template is untrusted body markup: raw pattern matching cannot tell an
 * attribute value from text, an escaped CSS identifier from an ordinary one, or a
 * hidden branch from rendered markup. parse5 builds the browser's own HTML tree and
 * css-tree builds the CSS tree, so the decisions below operate on the same shapes the
 * engine will see. Anything the parsers cannot represent safely fails closed.
 */

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** A reference found in markup or CSS, validated by the document owner. */
export type ReferenceValidator = (raw: string, where: string) => void;

type HtmlNode = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.ParentNode;
type HtmlElement = DefaultTreeAdapterTypes.Element;
type HtmlParent = DefaultTreeAdapterTypes.ParentNode;

/**
 * Elements that embed another document, load an opaque resource or hide markup in a
 * raw-text container. `<iframe src=…>` reaches reference validation first, so an
 * unsafe URL keeps its specific diagnostic; the element itself is still refused.
 */
const OPAQUE_ELEMENTS = new Set([
	'applet',
	'base',
	'bgsound',
	'embed',
	'fencedframe',
	'frame',
	'frameset',
	'iframe',
	'noembed',
	'noframes',
	'noscript',
	'object',
	'plaintext',
	'portal',
	'xmp',
]);

/** Attributes that name a resource or destination the engine or browser may load. */
const REFERENCE_ATTRIBUTES = new Set([
	'action',
	'archive',
	'attributionsrc',
	'background',
	'cite',
	'classid',
	'codebase',
	'data',
	'dynsrc',
	'formaction',
	'href',
	'icon',
	'imagesrcset',
	'longdesc',
	'lowsrc',
	'manifest',
	'ping',
	'poster',
	'profile',
	'src',
	'srcset',
	'usemap',
]);

/** CSS functions whose string arguments are URLs as well as `url()` tokens. */
const STRING_URL_FUNCTIONS = new Set(['image', 'image-set', '-webkit-image-set', 'cross-fade', '-webkit-cross-fade', 'src']);

/**
 * The only functions a string-URL function may take as arguments, besides gradients and
 * each other. Anything else (`var()`, `env()`, `attr()`, …) could substitute a URL string
 * declared elsewhere, which no single stylesheet can prove local.
 */
const IMAGE_ARGUMENT_FUNCTIONS = new Set([
	...STRING_URL_FUNCTIONS,
	'url', 'type', 'calc', 'min', 'max', 'clamp',
	'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark',
]);

function invalidMarkup(): Error {
	return templateInvalid('The template contains markup that cannot be validated safely.');
}

function invalidCss(label: string): Error {
	return templateInvalid(`The CSS in ${label} could not be parsed safely.`);
}

function isElement(node: HtmlNode): node is HtmlElement {
	return 'tagName' in node;
}

function isTextNode(node: HtmlNode): node is DefaultTreeAdapterTypes.TextNode {
	return node.nodeName === '#text';
}

function templateContentOf(element: HtmlElement): HtmlParent | null {
	const candidate = element as Partial<DefaultTreeAdapterTypes.Template>;
	return candidate.content ?? null;
}

function childList(parent: HtmlParent): HtmlNode[] {
	return parent.childNodes as HtmlNode[];
}

/**
 * The default tree, bounded while it is built: unclosed formatting tags are reopened in
 * every later paragraph, so a small input can ask for far more nodes than it has tags.
 */
function boundedTreeAdapter(): typeof defaultTreeAdapter {
	let nodes = 0;
	let open = 0;
	const count = (): void => {
		if ((nodes += 1) > MAX_HTML_NODES) throw templateInvalid(`The template markup produces more than ${MAX_HTML_NODES} nodes.`);
	};
	// Text is merged into the node before it, so only a new node counts.
	const countAdded = (parent: DefaultTreeAdapterTypes.ParentNode, insert: () => void): void => {
		const before = parent.childNodes.length;

		insert();

		if (parent.childNodes.length > before) count();
	};

	return {
		...defaultTreeAdapter,
		createElement: (...args) => {
			count();

			return defaultTreeAdapter.createElement(...args);
		},
		createCommentNode: (data) => {
			count();

			return defaultTreeAdapter.createCommentNode(data);
		},
		insertText: (parent, text) => countAdded(parent, () => defaultTreeAdapter.insertText(parent, text)),
		insertTextBefore: (parent, text, reference) =>
			countAdded(parent, () => defaultTreeAdapter.insertTextBefore(parent, text, reference)),
		onItemPush: () => {
			if ((open += 1) > MAX_OPEN_ELEMENTS) throw templateInvalid(`The template markup nests more than ${MAX_OPEN_ELEMENTS} elements.`);
		},
		onItemPop: () => {
			open -= 1;
		},
	};
}

function removeScripts(parent: HtmlParent): void {
	parent.childNodes = parent.childNodes.filter((child) => !(isElement(child) && child.tagName.toLowerCase() === 'script'));

	for (const child of childList(parent)) {
		if (!isElement(child)) continue;

		removeScripts(child);
		const content = templateContentOf(child);

		if (content !== null) removeScripts(content);
	}
}

/**
 * Parses a body fragment, removes script elements and inline handlers, validates every
 * reference and returns the serialized, well-formed markup.
 */
export function sanitizeHtmlFragment(html: string, validateReference: ReferenceValidator): string {
	const fragment = parseFragment(html, { treeAdapter: boundedTreeAdapter() });

	removeScripts(fragment);
	sanitizeChildren(fragment, validateReference);

	return serialize(fragment);
}

function sanitizeChildren(parent: HtmlParent, validateReference: ReferenceValidator): void {
	for (const child of childList(parent)) {
		if (isElement(child)) sanitizeElement(child, validateReference);
	}
}

function sanitizeElement(element: HtmlElement, validateReference: ReferenceValidator): void {
	if (element.namespaceURI !== HTML_NAMESPACE) throw invalidMarkup();

	const tagName = element.tagName.toLowerCase();

	sanitizeAttributes(element, validateReference);

	if (tagName === 'style') {
		assertStylesheetSafe(styleTextOf(element), 'an embedded style element in the template', validateReference);
	}

	if (tagName === 'meta') validateMeta(element);

	if (OPAQUE_ELEMENTS.has(tagName)) throw invalidMarkup();

	keepLeadingNewline(element, tagName);

	sanitizeChildren(element, validateReference);

	const content = templateContentOf(element);

	if (content !== null) sanitizeChildren(content, validateReference);
}

/**
 * The parser drops one newline right after these start tags and the serializer does not
 * write it back, so a text that begins with a blank line would lose it (S6).
 */
function keepLeadingNewline(element: HtmlElement, tagName: string): void {
	if (tagName !== 'pre' && tagName !== 'textarea' && tagName !== 'listing') return;

	const first = childList(element)[0];

	if (first !== undefined && isTextNode(first) && first.value.startsWith('\n')) first.value = `\n${first.value}`;
}

function sanitizeAttributes(element: HtmlElement, validateReference: ReferenceValidator): void {
	const kept: HtmlElement['attrs'] = [];

	for (const attribute of element.attrs) {
		const rawName = attribute.prefix === undefined
			? attribute.name
			: `${attribute.prefix}:${attribute.name}`;
		const name = rawName.toLowerCase();

		if (name === 'charset' && attribute.value.toLowerCase() !== 'utf-8') {
			throw templateInvalid('A charset attribute in the template declares a charset other than UTF-8.');
		}

		if (name.startsWith('on')) continue;

		if (name === 'style') {
			assertDeclarationListSafe(attribute.value, 'a style attribute in the template', validateReference);
			kept.push(attribute);
			continue;
		}

		const referenceName = referenceAttributeName(name);

		if (referenceName !== null) {
			validateReferenceAttribute(referenceName, attribute.value, validateReference);
			kept.push(attribute);
			continue;
		}

		// Language metadata is inert on the HTML elements admitted by sanitizeElement.
		if (name !== 'xml:lang' && (attribute.namespace !== undefined || name.includes(':'))) throw invalidMarkup();

		kept.push(attribute);
	}

	element.attrs = kept;
}

function referenceAttributeName(name: string): string | null {
	const local = name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : name;

	return REFERENCE_ATTRIBUTES.has(local) ? local : null;
}

function validateReferenceAttribute(
	name: string,
	value: string,
	validateReference: ReferenceValidator,
): void {
	const where = `<${name}> an attribute of the template`;

	if (name === 'srcset' || name === 'imagesrcset') {
		for (const candidate of parseSrcset(value)) validateReference(candidate, where);
		return;
	}

	if (name === 'ping' || name === 'archive' || name === 'attributionsrc') {
		for (const candidate of value.split(/\s+/)) {
			if (candidate !== '') validateReference(candidate, where);
		}

		return;
	}

	validateReference(value, where);
}

/** A `<meta http-equiv>` may neither navigate nor declare a charset other than UTF-8. */
function validateMeta(element: HtmlElement): void {
	const valueOf = (name: string): string =>
		(element.attrs.find((attribute) => attribute.name.toLowerCase() === name)?.value ?? '').trim().toLowerCase();
	const directive = valueOf('http-equiv');

	if (directive === 'refresh') throw invalidMarkup();

	if (directive === 'content-type' && /charset\s*=(?!\s*["']?utf-8["']?\s*(?:;|$))/.test(valueOf('content'))) {
		throw templateInvalid('A <meta> element in the template declares a charset other than UTF-8.');
	}
}

function styleTextOf(element: HtmlElement): string {
	let text = '';

	for (const child of childList(element)) {
		if (isTextNode(child)) text += child.value;
	}

	return text;
}

/** The WHATWG srcset URL/descriptor scan, bounded to the URLs it yields. */
function parseSrcset(value: string): string[] {
	const urls: string[] = [];
	const isSpace = (character: string): boolean => character === ' ' || character === '\t' || character === '\n' || character === '\r' || character === '\f';
	let index = 0;

	while (index < value.length) {
		while (index < value.length && (isSpace(value[index] ?? '') || value[index] === ',')) index += 1;

		if (index >= value.length) break;

		let url = '';

		while (index < value.length && !isSpace(value[index] ?? '')) {
			url += value[index] ?? '';
			index += 1;
		}

		if (url.endsWith(',')) {
			// A backward scan: a trailing-comma pattern retries from every comma of an inner run.
			let end = url.length;

			while (url[end - 1] === ',') end -= 1;

			const trimmed = url.slice(0, end);
			if (trimmed !== '') urls.push(trimmed);
			continue;
		}

		urls.push(url);

		// The standard's "in parentheses" state is a flag: parentheses do not nest.
		let parentheses = false;

		while (index < value.length) {
			const character = value[index] ?? '';

			if (character === '(') parentheses = true;
			else if (character === ')') parentheses = false;
			else if (character === ',' && !parentheses) {
				index += 1;
				break;
			}

			index += 1;
		}
	}

	return urls;
}

/** Validates a full stylesheet or one embedded `<style>` element. */
export function assertStylesheetSafe(css: string, label: string, validateReference: ReferenceValidator): void {
	const ast = parseCss(css, undefined, label);

	validateCssTree(ast, label, validateReference);
}

/** Validates one `style` attribute as a declaration list. */
function assertDeclarationListSafe(
	value: string,
	label: string,
	validateReference: ReferenceValidator,
): void {
	const ast = parseCss(value, 'declarationList', label);

	validateCssTree(ast, label, validateReference);
}

function parseCss(css: string, context: string | undefined, label: string): csstree.CssNode {
	const errors: string[] = [];
	let ast: csstree.CssNode;

	try {
		const options: csstree.ParseOptions = {
			parseCustomProperty: true,
			onParseError: (error) => {
				errors.push(error.message);
			},
		};

		if (context !== undefined) options.context = context;

		ast = csstree.parse(css, options);
	} catch {
		throw invalidCss(label);
	}

	if (errors.length > 0) throw invalidCss(label);

	return ast;
}

function validateCssTree(ast: csstree.CssNode, label: string, validateReference: ReferenceValidator): void {
	csstree.walk(ast, (node) => {
		if (node.type === 'Raw') throw invalidCss(label);

		if (node.type === 'Url') {
			validateReference(node.value, `url() in ${label}`);
			return;
		}

		if (node.type === 'Function') {
			const name = decodeCssName(node.name);

			// A plain url() parses as a Url node. An escaped name does not, and then css-tree
			// and the browser disagree about where the address ends.
			if (name === 'url') throw invalidCss(label);

			if (STRING_URL_FUNCTIONS.has(name)) {
				for (const child of node.children) {
					if (child.type === 'String') validateReference(child.value, `url() in ${label}`);

					if (child.type === 'Function') {
						const argument = decodeCssName(child.name);

						// An unresolvable argument is reported like the remote URL it may hide.
						if (!IMAGE_ARGUMENT_FUNCTIONS.has(argument) && !argument.endsWith('-gradient')) {
							validateReference('unresolved:', `url() in ${label}`);
						}
					}
				}
			}

			return;
		}

		if (node.type === 'Atrule' && decodeCssName(node.name) === 'charset' && !isUtf8Charset(node)) {
			throw templateInvalid(`The CSS in ${label} declares a charset other than UTF-8.`);
		}

		if (node.type === 'Atrule' && decodeCssName(node.name) === 'import') {
			validateImportTarget(node, label, validateReference);
		}
	});
}

/** Whether an `@charset` names UTF-8, quoted or not. */
function isUtf8Charset(node: csstree.Atrule): boolean {
	const prelude = node.prelude;

	if (prelude === null || prelude.type !== 'AtrulePrelude') return false;

	const [first, second] = Array.from(prelude.children);

	if (second !== undefined) return false;

	return (first?.type === 'String' && first.value.toLowerCase() === 'utf-8')
		|| (first?.type === 'Identifier' && first.name.toLowerCase() === 'utf-8');
}

function validateImportTarget(
	node: csstree.Atrule,
	label: string,
	validateReference: ReferenceValidator,
): void {
	const prelude = node.prelude;

	if (prelude === null || prelude.type !== 'AtrulePrelude') throw invalidCss(label);

	let first: csstree.CssNode | null = null;

	for (const child of prelude.children) {
		if (child.type === 'WhiteSpace' || child.type === 'Comment') continue;
		first = child;
		break;
	}

	if (first === null) throw invalidCss(label);

	if (first.type === 'String') {
		validateReference(first.value, `@import in ${label}`);
		return;
	}

	if (first.type === 'Url') return;

	if (first.type === 'Function' && decodeCssName(first.name) === 'url') return;

	throw invalidCss(label);
}

function decodeCssName(name: string): string {
	return csstree.ident.decode(name).toLowerCase();
}

/**
 * Whether a stylesheet declares an `@page` rule, reading the parsed at-rule name so
 * CSS escapes and comments cannot hide it.
 */
export function stylesheetDefinesPageRule(css: string): boolean {
	let ast: csstree.CssNode;

	try {
		ast = csstree.parse(css, { parseCustomProperty: true });
	} catch {
		return false;
	}

	let found = false;

	csstree.walk(ast, (node) => {
		if (node.type === 'Atrule' && decodeCssName(node.name) === 'page') found = true;
	});

	return found;
}
