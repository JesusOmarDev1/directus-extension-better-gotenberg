import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const PDF_TO_CSS_UNITS = 96 / 72;
const MAX_BITMAP_DIMENSION = 8192;
const MAX_BITMAP_PIXELS = 16 * 1024 * 1024;

class FakeStyle {
	constructor() {
		this._variables = new Map();
	}

	setProperty(name, value) {
		const text = String(value);
		this._variables.set(name, text);
		this[name] = text;
	}

	removeProperty(name) {
		const previous = this._variables.get(name) ?? '';
		this._variables.delete(name);
		delete this[name];
		return previous;
	}

	getPropertyValue(name) {
		return this._variables.get(name) ?? '';
	}
}

class FakeClassList {
	constructor() {
		this._classes = new Set();
	}

	add(...names) {
		for (const name of names) this._classes.add(name);
	}

	remove(...names) {
		for (const name of names) this._classes.delete(name);
	}

	contains(name) {
		return this._classes.has(name);
	}
}

class FakeElement {
	constructor(tagName) {
		this.tagName = tagName.toUpperCase();
		this.style = new FakeStyle();
		this.classList = new FakeClassList();
		this.children = [];
		this.attributes = new Map();
		this.dataset = {};
		this.parentNode = null;
		this.textContent = '';
		this.className = '';
		this.dir = '';
		this.ariaHidden = null;
	}

	append(...nodes) {
		for (const node of nodes) {
			if (node.parentNode) node.remove();
			node.parentNode = this;
			this.children.push(node);
		}
	}

	remove() {
		if (!this.parentNode) return;
		const index = this.parentNode.children.indexOf(this);
		if (index >= 0) this.parentNode.children.splice(index, 1);
		this.parentNode = null;
	}

	replaceChildren(...nodes) {
		for (const child of this.children) child.parentNode = null;
		this.children = [];
		this.append(...nodes);
	}

	setAttribute(name, value) {
		this.attributes.set(name, String(value));
	}

	getAttribute(name) {
		return this.attributes.get(name) ?? null;
	}

	removeAttribute(name) {
		this.attributes.delete(name);
	}

	getBoundingClientRect() {
		return { width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10 };
	}
}

function createContext(canvas) {
	const target = {
		canvas,
		measureText(text) {
			const length = String(text ?? '').length;
			return {
				width: length === 0 ? 0 : length * 7,
				fontBoundingBoxAscent: 8,
				fontBoundingBoxDescent: 2,
				actualBoundingBoxAscent: 8,
				actualBoundingBoxDescent: 2,
			};
		},
		createImageData(width, height) {
			const w = Math.max(1, Number(width) || 1);
			const h = Math.max(1, Number(height) || 1);
			return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
		},
		getImageData(x, y, width, height) {
			const w = Math.max(1, Number(width) || 1);
			const h = Math.max(1, Number(height) || 1);
			return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
		},
		createLinearGradient() {
			return { addColorStop() {} };
		},
		createRadialGradient() {
			return { addColorStop() {} };
		},
		createPattern() {
			return {};
		},
		getTransform() {
			return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
		},
		getLineDash() {
			return [];
		},
	};

	return new Proxy(target, {
		get(object, property) {
			if (property in object) return object[property];
			if (typeof property === 'symbol') return undefined;
			return () => {};
		},
		set(object, property, value) {
			object[property] = value;
			return true;
		},
	});
}

class FakeCanvas extends FakeElement {
	constructor() {
		super('canvas');
		this.width = 300;
		this.height = 150;
		this._context = createContext(this);
	}

	getContext() {
		return this._context;
	}
}

function installFakeDom() {
	document = {
		body: new FakeElement('body'),
		documentElement: new FakeElement('html'),
		createElement(tagName) {
			return tagName === 'canvas' ? new FakeCanvas() : new FakeElement(tagName);
		},
	};
	globalThis.document = document;
}

let document;
let savedDevicePixelRatio;
let savedPdfjsWorker;
let savedDocument;

function setDevicePixelRatio(value) {
	Object.defineProperty(globalThis, 'devicePixelRatio', {
		configurable: true,
		writable: true,
		value,
	});
}

function findText(root, text) {
	if (root.textContent === text) return root;
	for (const child of root.children ?? []) {
		const match = findText(child, text);
		if (match) return match;
	}
	return null;
}

function makePdf(pages = [{ width: 200, height: 300, text: 'Hello PDF' }]) {
	const objects = [];
	objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
	const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ');
	objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
	objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

	pages.forEach((page, index) => {
		const pageObject = 4 + index * 2;
		const contentObject = 5 + index * 2;
		const rotation = page.rotate ? ` /Rotate ${page.rotate}` : '';
		const stream = page.text ? `BT /F1 12 Tf 20 ${page.height - 50} Td (${page.text}) Tj ET` : '';
		objects[pageObject] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}]${rotation} /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObject} 0 R >>`;
		objects[contentObject] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
	});

	let pdf = '%PDF-1.4\n';
	const offsets = [0];
	for (let index = 1; index < objects.length; index++) {
		offsets[index] = pdf.length;
		pdf += `${index} 0 obj\n${objects[index]}\nendobj\n`;
	}
	const xrefOffset = pdf.length;
	pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
	for (let index = 1; index < objects.length; index++) {
		pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

	return new Blob([new TextEncoder().encode(pdf)], { type: 'application/pdf' });
}

execFileSync(process.execPath, ['scripts/pdf-worker.mjs'], { cwd: repositoryRoot, stdio: 'pipe' });
savedDocument = globalThis.document;
savedDevicePixelRatio = globalThis.devicePixelRatio;
savedPdfjsWorker = globalThis.pdfjsWorker;
installFakeDom();
globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
const { openPdf } = await import('../../src/interface/pdf-renderer.ts');

test.after(() => {
	if (savedDocument === undefined) delete globalThis.document;
	else globalThis.document = savedDocument;
	if (savedDevicePixelRatio === undefined) delete globalThis.devicePixelRatio;
	else setDevicePixelRatio(savedDevicePixelRatio);
	if (savedPdfjsWorker === undefined) delete globalThis.pdfjsWorker;
	else globalThis.pdfjsWorker = savedPdfjsWorker;
});

test('S1: the generated worker module embeds the exact pinned legacy pdfjs worker bytes', async () => {
	const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
	const installed = JSON.parse(await readFile(new URL('../../node_modules/pdfjs-dist/package.json', import.meta.url), 'utf8'));
	const workerBytes = await readFile(new URL('../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url));
	const generated = await import('../../src/interface/pdf-worker-source.js');
	const gitignore = await readFile(new URL('../../.gitignore', import.meta.url), 'utf8');

	assert.equal(manifest.devDependencies['pdfjs-dist'], '6.4.299');
	assert.equal(installed.version, '6.4.299');
	assert.equal(manifest.scripts.prebuild, 'node scripts/pdf-worker.mjs');
	assert.equal(manifest.scripts.predev, 'node scripts/pdf-worker.mjs');
	assert.match(gitignore, /^src\/interface\/pdf-worker-source\.js$/m);
	assert.ok(Buffer.from(generated.PDF_WORKER_SOURCE, 'utf8').equals(workerBytes), 'embedded source matches the worker bytes');
});

test('S1: openPdf reports page count and CSS-pixel page sizes with page and requested rotation', async () => {
	const renderer = await openPdf(makePdf([
		{ width: 595, height: 842, text: 'First' },
		{ width: 200, height: 300, text: 'Second' },
		{ width: 200, height: 300, text: 'Rotated', rotate: 90 },
	]));

	try {
		assert.equal(renderer.pageCount, 3);

		const portrait = await renderer.size(1, 0);
		assert.ok(Math.abs(portrait.width - 595 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(portrait.height - 842 * PDF_TO_CSS_UNITS) < 1e-6);

		const landscape = await renderer.size(1, 90);
		assert.ok(Math.abs(landscape.width - 842 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(landscape.height - 595 * PDF_TO_CSS_UNITS) < 1e-6);

		const negative = await renderer.size(2, -90);
		assert.ok(Math.abs(negative.width - 300 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(negative.height - 200 * PDF_TO_CSS_UNITS) < 1e-6);

		const intrinsic = await renderer.size(3, 0);
		assert.ok(Math.abs(intrinsic.width - 300 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(intrinsic.height - 200 * PDF_TO_CSS_UNITS) < 1e-6);
		const intrinsicPlusHalfTurn = await renderer.size(3, 90);
		assert.ok(Math.abs(intrinsicPlusHalfTurn.width - 200 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(intrinsicPlusHalfTurn.height - 300 * PDF_TO_CSS_UNITS) < 1e-6);

		await assert.rejects(() => renderer.size(0, 0), /page/i);
		await assert.rejects(() => renderer.size(4, 0), /page/i);
		await assert.rejects(() => renderer.size(1, 45), /rotation/i);
	} finally {
		await renderer.destroy();
	}
});

test('S1: render paints a DPR-aware canvas and fills the aligned selectable text layer', async () => {
	setDevicePixelRatio(2);
	const renderer = await openPdf(makePdf([{ width: 200, height: 300, text: 'Hello PDF' }]));

	try {
		const canvas = document.createElement('canvas');
		const textLayer = document.createElement('div');
		textLayer.classList.add('textLayer');

		await renderer.render(1, 0, 1, canvas, textLayer);

		const cssWidth = 200 * PDF_TO_CSS_UNITS;
		const cssHeight = 300 * PDF_TO_CSS_UNITS;
		assert.ok(Math.abs(parseFloat(canvas.style.width) - cssWidth) < 1e-6);
		assert.ok(Math.abs(parseFloat(canvas.style.height) - cssHeight) < 1e-6);
		assert.equal(canvas.width, Math.floor(cssWidth * 2));
		assert.equal(canvas.height, Math.floor(cssHeight * 2));
		assert.equal(textLayer.classList.contains('textLayer'), true);
		assert.equal(textLayer.classList.contains('pdf-studio-text-layer'), true);
		assert.equal(textLayer.getAttribute('data-main-rotation'), '0');
		assert.equal(textLayer.style.getPropertyValue('--scale-factor'), String(PDF_TO_CSS_UNITS));
		const span = findText(textLayer, 'Hello PDF');
		assert.ok(span, 'the rendered text is present in the text layer');
		assert.equal(span.getAttribute('role'), 'presentation');
		assert.match(span.style.left, /%$/);
		assert.match(span.style.top, /%$/);
		assert.notEqual(span.style.getPropertyValue('--font-height'), '');
	} finally {
		await renderer.destroy();
	}
});

test('S1: rotated rendering swaps canvas bounds and rotates the text layer', async () => {
	setDevicePixelRatio(1);
	const renderer = await openPdf(makePdf([{ width: 200, height: 300, text: 'Rotate Me' }]));

	try {
		const canvas = document.createElement('canvas');
		const textLayer = document.createElement('div');
		textLayer.classList.add('textLayer');

		await renderer.render(1, 90, 2, canvas, textLayer);

		const cssWidth = 300 * PDF_TO_CSS_UNITS * 2;
		const cssHeight = 200 * PDF_TO_CSS_UNITS * 2;
		assert.ok(Math.abs(parseFloat(canvas.style.width) - cssWidth) < 1e-6);
		assert.ok(Math.abs(parseFloat(canvas.style.height) - cssHeight) < 1e-6);
		assert.equal(canvas.width, Math.floor(cssWidth));
		assert.equal(canvas.height, Math.floor(cssHeight));
		assert.equal(textLayer.getAttribute('data-main-rotation'), '90');
		assert.equal(textLayer.style.getPropertyValue('--scale-factor'), String(2 * PDF_TO_CSS_UNITS));
		assert.ok(findText(textLayer, 'Rotate Me'));
	} finally {
		await renderer.destroy();
	}
});

test('S1: the canvas bitmap is bounded by dimension and area caps at high DPR and zoom', async () => {
	setDevicePixelRatio(10);
	const renderer = await openPdf(makePdf([{ width: 200, height: 300, text: 'Bounded' }]));

	try {
		const canvas = document.createElement('canvas');
		const textLayer = document.createElement('div');
		textLayer.classList.add('textLayer');

		await renderer.render(1, 0, 8, canvas, textLayer);

		const cssWidth = 200 * PDF_TO_CSS_UNITS * 8;
		const cssHeight = 300 * PDF_TO_CSS_UNITS * 8;
		assert.ok(canvas.width <= MAX_BITMAP_DIMENSION);
		assert.ok(canvas.height <= MAX_BITMAP_DIMENSION);
		assert.ok(canvas.width * canvas.height <= MAX_BITMAP_PIXELS);
		assert.ok(canvas.width < cssWidth * 10);
		assert.ok(canvas.height < cssHeight * 10);
		assert.ok(canvas.width >= Math.floor(cssWidth));
		assert.ok(canvas.height >= Math.floor(cssHeight));
	} finally {
		await renderer.destroy();
	}
});

test('S1: overlapping renders keep the latest request and never paint the stale one last', async () => {
	setDevicePixelRatio(1);
	const renderer = await openPdf(makePdf([
		{ width: 200, height: 300, text: 'First' },
		{ width: 300, height: 200, text: 'Second' },
	]));

	try {
		const canvas = document.createElement('canvas');
		const textLayer = document.createElement('div');
		textLayer.classList.add('textLayer');

		const stale = renderer.render(1, 0, 1, canvas, textLayer);
		const latest = renderer.render(2, 90, 1, canvas, textLayer);
		await Promise.all([stale, latest]);

		assert.ok(Math.abs(parseFloat(canvas.style.width) - 200 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(parseFloat(canvas.style.height) - 300 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.equal(textLayer.getAttribute('data-main-rotation'), '90');
		assert.equal(findText(textLayer, 'Second') !== null, true);
		assert.equal(findText(textLayer, 'First'), null);

		const first = renderer.render(2, 0, 2, canvas, textLayer);
		const second = renderer.render(1, 180, 1, canvas, textLayer);
		const third = renderer.render(1, 0, 1, canvas, textLayer);
		await Promise.all([first, second, third]);

		assert.ok(Math.abs(parseFloat(canvas.style.width) - 200 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.ok(Math.abs(parseFloat(canvas.style.height) - 300 * PDF_TO_CSS_UNITS) < 1e-6);
		assert.equal(textLayer.getAttribute('data-main-rotation'), '0');
		assert.equal(findText(textLayer, 'First') !== null, true);
		assert.equal(findText(textLayer, 'Second'), null);
	} finally {
		await renderer.destroy();
	}
});

test('S1: destroy cancels in-flight work, is idempotent, rejects later calls and isolates documents', async () => {
	setDevicePixelRatio(1);
	const [first, second] = await Promise.all([
		openPdf(makePdf([{ width: 200, height: 300, text: 'One' }])),
		openPdf(makePdf([{ width: 300, height: 200, text: 'Two' }, { width: 300, height: 200, text: 'Three' }])),
	]);

	const canvas = document.createElement('canvas');
	const textLayer = document.createElement('div');
	textLayer.classList.add('textLayer');
	const pending = first.render(1, 0, 1, canvas, textLayer);

	await first.destroy();
	await first.destroy();
	await pending;

	await assert.rejects(() => first.size(1, 0), /destroyed/i);
	await assert.rejects(() => first.render(1, 0, 1, canvas, textLayer), /destroyed/i);

	assert.equal(second.pageCount, 2);
	const secondSize = await second.size(2, 0);
	assert.ok(Math.abs(secondSize.width - 300 * PDF_TO_CSS_UNITS) < 1e-6);
	const secondText = document.createElement('div');
	secondText.classList.add('textLayer');
	await second.render(2, 0, 1, canvas, secondText);
	assert.ok(findText(secondText, 'Three'));
	await second.destroy();
});

test('S1: the text layer stylesheet is scoped and keeps rotated text selectable and aligned', async () => {
	const css = await readFile(new URL('../../src/interface/pdf-text-layer.css', import.meta.url), 'utf8');
	const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
	const selectors = [...rules.matchAll(/([^{}]+)\{/g)].map((match) => match[1].trim());

	assert.ok(selectors.length > 0);
	for (const selectorList of selectors) {
		for (const selector of selectorList.split(',')) {
			assert.match(
				selector.trim(),
				/^\.textLayer\.pdf-studio-text-layer(?:$|[\s:.>[])/,
				`selector "${selector.trim()}" stays scoped to the PDF Studio text layer`,
			);
		}
	}

	assert.match(rules, /--total-scale-factor/);
	assert.match(rules, /user-select:\s*text/);
	assert.match(rules, /color:\s*transparent/);
	assert.match(rules, /white-space:\s*pre/);
	assert.match(rules, /\.textLayer\.pdf-studio-text-layer\[data-main-rotation="90"\]\s*\{\s*transform:\s*rotate\(90deg\)\s*translateY\(-100%\)/);
	assert.match(rules, /\.textLayer\.pdf-studio-text-layer\[data-main-rotation="180"\]\s*\{\s*transform:\s*rotate\(180deg\)\s*translate\(-100%,\s*-100%\)/);
	assert.match(rules, /\.textLayer\.pdf-studio-text-layer\[data-main-rotation="270"\]\s*\{\s*transform:\s*rotate\(270deg\)\s*translateX\(-100%\)/);
});
