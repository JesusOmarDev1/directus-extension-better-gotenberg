import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { composeDocument } from '../../src/generate/document.ts';
import { createRecordRenderer } from '../../src/generate/record.ts';
import { loadTemplate } from '../../src/generate/template.ts';
import { applyTranslations } from '../../src/generate/translations.ts';
import { renderTemplate } from '../../src/render/index.ts';
import { PDF_STUDIO_CODES } from '../../src/shared/errors.ts';

/**
 * The end-user skill teaches by example, so every fenced block in it runs through the
 * real template loading, rendering and document safety path. A block declares what it
 * is in its info string; a block that declares nothing fails the suite.
 */

const ROOT = new URL('../../skills/pdf-studio-templates/', import.meta.url);

/** Info string kind to the template column the block is stored in. */
const COLUMNS = {
	body: 'html',
	header: 'header_html',
	footer: 'footer_html',
	watermark: 'pdf_watermark',
	css: 'css',
	theme: null,
};

const INFO = /^(?:html|css|text) (body|header|footer|watermark|css|theme)(?: rejected=(PDF_STUDIO_[A-Z_]+))?$/;

const FULL_RECORD = {
	id: 1,
	number: 'OS-104',
	title: 'Order',
	notes: 'First line\nSecond <line>',
	total: '1250.50',
	photo: 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f',
	paid: false,
	color: '#1f3a5f',
	issued_at_text: '4 March 2026',
	issued_on: '2026-03-04',
	created_at: '2026-03-05T00:00:00.000Z',
	rate: '0.16',
	customer: { name: 'Alicia', email: 'alicia@example.com', address: { city: 'Puebla' } },
	currency: 'USD',
	status: 'paid',
	translations: [{ languages_code: 'en-US' }, { languages_code: 'es-MX' }],
	lines: [
		{ product: 'Keyboard', quantity: 2, active: true, taxes: [{ rate: 16 }], term: 'Fall', course: { code: 'A-1' } },
		{ product: 'Mouse', quantity: 1, active: false, taxes: [], term: 'Spring', course: null },
	],
	tags: ['urgent', 'export'],
	labels: [{ labels_id: { name: 'fragile' } }],
	meta: { shipping: { city: 'Puebla' } },
};

/** The same columns with nothing in them: every guarded example has to survive this. */
const SPARSE_RECORD = {
	...FULL_RECORD,
	notes: null,
	total: null,
	photo: null,
	color: null,
	currency: null,
	status: null,
	issued_at_text: null,
	issued_on: null,
	created_at: null,
	rate: null,
	customer: null,
	lines: [],
	tags: [],
	labels: [],
	meta: null,
};

/** The active row is picked as a run would pick it. */
const TRANSLATIONS = [{ path: ['translations'], field: 'languages_code', collection: 'languages', key: 'code' }];

applyTranslations([FULL_RECORD], TRANSLATIONS, ['en-US']);

/** A 1x1 PNG, so `{{logo}}` renders something. */
const PNG = Uint8Array.from(Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64',
));

function markdownFiles() {
	const references = new URL('references/', ROOT);

	return [new URL('SKILL.md', ROOT), ...readdirSync(references).map((name) => new URL(name, references))];
}

function read(url) {
	return readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
}

/** Every fenced block of one page, whatever its info string says. */
function fences(url) {
	const name = url.pathname.split('/').pop();
	const blocks = [];
	let open = null;

	read(url).split('\n').forEach((line, index) => {
		const fence = /^\s*(```+|~~~+)\s*(.*)$/.exec(line);

		if (open === null) {
			if (fence) open = { where: `${name}:${index + 1}`, info: fence[2].trim(), lines: [] };
		} else if (fence && fence[2] === '') {
			blocks.push({ ...open, source: open.lines.join('\n') });
			open = null;
		} else {
			open.lines.push(line);
		}
	});

	assert.equal(open, null, `${name} has an unclosed code fence`);

	return blocks;
}

/** The invoice example reads its own schema; its translated name is picked as a run would. */
function invoiceRecord(full) {
	const translations = [{ languages_code: 'es-MX', name: 'Teclado' }];

	applyTranslations([{ translations }], [{ path: ['translations'], field: 'languages_code', collection: 'languages', key: 'code' }], ['es-MX']);

	const line = {
		position: 1, active: true, qty: 2, unit_price: '10.50', tax_amount: '3.36',
		product: { sku: 'K-1', photo: FULL_RECORD.photo, translations },
		taxes: [{ name: 'IVA', rate: '0.16', amount: '3.36' }],
	};

	return {
		id: 1, number: 'F-1', status: 'paid', issued_on: '2026-03-04', confirmed_at: '2026-03-05T02:30:00Z',
		discount: full ? '1.00' : null,
		customer: full ? { name: 'Alicia', address: { street: 'Calle 1', city: 'Puebla', zip: '72000' } } : null,
		lines: full ? [line, { ...line, position: 2, product: null, taxes: [] }] : [],
		tags: full ? [{ tags_id: { name: 'export' } }] : [],
	};
}

async function compose(kind, source, record) {
	const column = COLUMNS[kind];
	const row = { id: 1, html: '<p>body</p>', theme: 1, logo: 'logo-id' };

	if (column !== null) row[column] = source;

	const template = await loadTemplate({
		readCollectionTemplate: async () => ({ state: 'assigned', templateId: 1 }),
		readTemplateById: async () => row,
		readLogoById: async () => ({ state: 'ok', bytes: PNG, type: 'image/png' }),
	}, { collection: 'orders' });
	const image = () => `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`;
	const { watermark, ...parts } = createRecordRenderer(template, { watermark: true })(record, '1', image);

	return composeDocument({ ...parts, templateCss: template.css, themeCss: kind === 'theme' ? source : null });
}

const blocks = markdownFiles().flatMap(fences);

test('the skill carries examples of every template column', () => {
	const kinds = new Set(blocks.map((block) => INFO.exec(block.info)?.[1]));

	for (const kind of Object.keys(COLUMNS)) assert.ok(kinds.has(kind), `no ${kind} example`);
});

for (const block of blocks) {
	test(`example ${block.where}`, async () => {
		const match = INFO.exec(block.info);

		assert.ok(match, `${block.where}: unmarked code block "${block.info}", so nothing would check it`);

		const [, kind, rejected] = match;

		if (rejected !== undefined) {
			await assert.rejects(compose(kind, block.source, FULL_RECORD), { code: rejected });
			return;
		}

		// A CSS column takes no markers: it would reach the engine with the braces in it.
		if (kind === 'css' || kind === 'theme') assert.doesNotMatch(block.source, /\{\{/);

		const records = block.where.startsWith('invoice-example.md')
			? [invoiceRecord(true), invoiceRecord(false)]
			: [FULL_RECORD, SPARSE_RECORD];

		for (const record of records) await compose(kind, block.source, record);
	});
}

test('the fixed-label recipe follows the active translation row, with its fallbacks', () => {
	const { source } = blocks.find((block) => block.source.includes('languages_code =='));
	const label = (wanted) => {
		const record = { translations: [{ languages_code: 'en-US' }, { languages_code: 'es-MX' }] };

		applyTranslations([record], TRANSLATIONS, wanted);

		return renderTemplate(source, record);
	};

	assert.equal(label(['es-MX']), '<h2>Agenda</h2>');
	assert.equal(label(['es']), '<h2>Agenda</h2>');
	assert.equal(label(['fr', 'es-MX']), '<h2>Agenda</h2>');
	assert.equal(label(['en-US']), '<h2>Schedule</h2>');
	assert.throws(() => label(['fr']));
});

test('every error code the skill names exists', () => {
	const named = markdownFiles().flatMap((url) => read(url).match(/PDF_STUDIO_[A-Z_]+/g) ?? []);

	assert.ok(named.length > 0);
	for (const code of named) assert.ok(PDF_STUDIO_CODES.includes(code), `unknown code ${code}`);
});

test('the skill folder is self-contained', () => {
	for (const url of markdownFiles()) {
		const page = read(url);

		assert.doesNotMatch(page, /\b(?:src|test|docs)\//, `${url.pathname} points into the repository`);

		for (const [, target] of page.matchAll(/\]\((?!https?:|#)([^)#]+)/g)) {
			const resolved = new URL(target, url);

			assert.ok(resolved.href.startsWith(ROOT.href) && existsSync(resolved), `${url.pathname}: broken link ${target}`);
		}
	}
});
