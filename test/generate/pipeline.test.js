import test from 'node:test';
import assert from 'node:assert/strict';

import { generate } from '../../src/generate/pipeline.ts';
import { fontConflict } from '../../src/generate/diagnostics.ts';
import { MAX_BATCH_PDF_BYTES, MAX_BATCH_PDF_MIB, MAX_CONCURRENT_CONVERSIONS } from '../../src/shared/limits.ts';
import { emptyFonts, fakeDataPort, fakeFontTree, fakeHttp, filenames, partText, pdfBytes, settings, inLocale } from './support.js';

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: 'h1{}', theme: 3 };
const THEME = { 3: { id: 3, name: 'Test', css: '' } };

function dataWithTheme(config = {}) {
	return fakeDataPort({ themesById: THEME, ...config });
}

function deps(overrides = {}) {
	const data = overrides.data ?? dataWithTheme({ templatesForCollection: [TEMPLATE], records: [], ...(overrides.config ?? {}) });
	const transport = overrides.transport ?? fakeHttp(overrides.respond);

	return { data, http: transport.http, fonts: overrides.fonts ?? emptyFonts(), calls: transport.calls };
}

function filePart(parts, name) {
	return parts.find((part) => part.filename === name);
}

/** The `stages` form field of one recorded request, or undefined when none was sent. */
function stagesPart(call) {
	return call.parts.find((part) => part.name === 'stages');
}

/** The parsed stage list of one recorded request, or null when none was sent. */
function stagesOf(call) {
	const part = stagesPart(call);

	return part === undefined ? null : JSON.parse(partText(part));
}

/** The metadata stage every document carries (S3). */
function titled(title) {
	return { op: 'set-metadata', title };
}

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

function zipEntryNames(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const names = [];
	let offset = 0;

	while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
		const nameLength = view.getUint16(offset + 26, true);
		const extraLength = view.getUint16(offset + 28, true);
		const size = view.getUint32(offset + 18, true);

		names.push(new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength)));
		offset += 30 + nameLength + extraLength + size;
	}

	return names;
}

test('S4: one record returns one PDF named after its title', async () => {
	const { data, http, calls } = deps({
		config: { records: [{ id: 'r1', title: 'Factura 2024/05' }] },
	});

	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.equal(result.count, 1);
	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.filename, 'acme-Factura-2024-05.pdf');
	assert.deepEqual([...result.bytes], [...pdfBytes('out')]);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, 'http://gotenberg:3000/forms/chromium/convert/html');
	assert.deepEqual(filenames(calls[0].parts).filter(Boolean), ['index.html', 'global.css', 'template.css']);
	assert.match(partText(filePart(calls[0].parts, 'index.html')), /<h1>Factura 2024\/05<\/h1>/);
	assert.ok(partText(filePart(calls[0].parts, 'global.css')).startsWith('@page { size: A4 portrait; margin: 12mm; }'));
	assert.equal(partText(filePart(calls[0].parts, 'template.css')), 'h1{}');
});

test('S4: several records return separate PDFs in one ZIP by default', async () => {
	const { data, http, calls } = deps({
		config: { records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] },
	});

	const result = await generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http });

	assert.equal(result.count, 2);
	assert.equal(result.contentType, 'application/zip');
	assert.equal(result.filename, 'acme-2-documents.zip');
	assert.deepEqual(zipEntryNames(result.bytes), ['0001.pdf', '0002.pdf']);
	assert.equal(calls.length, 2, 'one conversion per record');
	assert.ok(calls.every((call) => call.url.endsWith('/forms/chromium/convert/html')));
	assert.match(partText(filePart(calls[1].parts, 'index.html')), /<h1>Dos<\/h1>/);
});

test('S28: batch conversions run up to the shared bound and keep selection order', async () => {
	const total = MAX_CONCURRENT_CONVERSIONS + 3;
	const records = Array.from({ length: total }, (unused, index) => ({ id: `r${index + 1}`, title: `Record ${index + 1}` }));
	let active = 0;
	let peak = 0;
	const http = async () => {
		active += 1;
		peak = Math.max(peak, active);
		await new Promise((resolve) => setTimeout(resolve, 10));
		active -= 1;
		return { status: 200, ok: true, traceId: null, bytes: pdfBytes('out'), message: '' };
	};
	const { data } = deps({ config: { records } });

	const result = await generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http });

	assert.equal(result.count, total);
	assert.equal(peak, MAX_CONCURRENT_CONVERSIONS, 'the run keeps the bounded number of conversions in flight');
	assert.deepEqual(
		zipEntryNames(result.bytes),
		records.map((unused, index) => `${String(index + 1).padStart(4, '0')}.pdf`),
		'selection order is preserved in the archive',
	);
});

test('S28: a failed conversion stops scheduling new conversions', async () => {
	const total = 10;
	const records = Array.from({ length: total }, (unused, index) => ({ id: `r${index + 1}`, title: `Record ${index + 1}` }));
	let started = 0;
	const http = async () => {
		started += 1;
		throw new Error('connection reset');
	};
	const { data } = deps({ config: { records } });

	await assert.rejects(() => generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		return true;
	});

	assert.ok(started <= MAX_CONCURRENT_CONVERSIONS, `only the in-flight conversions started (${started})`);
});

test('S4: a merged PDF goes through the merge stage ordered by internal filenames', async () => {
	const { data, http, calls } = deps({
		config: { records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] },
		transport: fakeHttp((call) =>
			call.url.endsWith('/pipe') ? { bytes: pdfBytes('merged') } : { bytes: pdfBytes(call.parts[0] ? 'first' : 'x') },
		),
	});

	const result = await generate({ collection: 'invoices', ids: ['r1', 'r2'], output: 'merged' }, { data, http });

	assert.equal(calls.length, 3, 'two conversions and one merge');
	assert.equal(calls[2].url, 'http://gotenberg:3000/forms/pdf/pipe');
	assert.deepEqual(filenames(calls[2].parts).filter(Boolean), ['0001.pdf', '0002.pdf']);
	assert.equal(partText(calls[2].parts.at(-1)), '[{"op":"merge"},{"op":"set-metadata","title":"acme-2-documents"}]');
	assert.deepEqual([...calls[2].parts[0].bytes], [...pdfBytes('first')], 'the merge carries the first converted PDF');
	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.filename, 'acme-2-documents.pdf');
	assert.deepEqual([...result.bytes], [...pdfBytes('merged')]);
});

test('S4: empty permitted values do not block generation', async () => {
	const template = { ...TEMPLATE, html: '<h1>{{ $title }}</h1>{{#if $notes}}<p>{{ $notes }}</p>{{else}}<p>sin notas</p>{{/if}}' };
	const { data, http } = deps({
		data: dataWithTheme({ templatesForCollection: [template], records: [{ id: 'r1', title: null, notes: '' }] }),
	});

	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.equal(result.count, 1);
});

test('S4: a field the reader cannot see is a diagnostic naming the record, not an empty render', async () => {
	const template = { ...TEMPLATE, html: '<h1>{{ $title }}</h1><p>{{ $secret }}</p>' };
	const { data, http, calls } = deps({
		data: dataWithTheme({ templatesForCollection: [template], records: [{ id: 'r1', title: 'SECRET TITLE' }] }),
	});

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_FIELD_UNAVAILABLE');
		assert.match(error.message, /record r1/);
		assert.match(error.message, /permissions/);
		assert.doesNotMatch(error.message, /SECRET TITLE/, 'no document data is echoed');
		return true;
	});

	assert.equal(calls.length, 0, 'nothing is converted after a diagnostic');
});

test('S7: a theme the user cannot read stops the run before any conversion', async () => {
	const template = { ...TEMPLATE, theme: 3 };
	const { data, http, calls } = deps({
		data: fakeDataPort({ templatesForCollection: [template], themesById: {}, records: [{ id: 'r1', title: 'Uno' }] }),
	});

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_THEME_UNAVAILABLE');
		return true;
	});

	assert.equal(calls.length, 0);
});

test('S4: a readable theme stylesheet is sent with the document', async () => {
	const template = { ...TEMPLATE, theme: 3 };
	const { data, http, calls } = deps({
		data: fakeDataPort({
			templatesForCollection: [template],
			themesById: { 3: { id: 3, name: 'Professional', css: ':root{--pdf-accent:#123;}' } },
			records: [{ id: 'r1', title: 'Uno' }],
		}),
	});

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.deepEqual(filenames(calls[0].parts).filter(Boolean), ['index.html', 'global.css', 'theme.css', 'template.css']);
	assert.ok(partText(calls[0].parts[3]).startsWith('@page { size: A4 portrait; margin: 12mm; }'));
	assert.equal(partText(calls[0].parts[4]), ':root{--pdf-accent:#123;}');
});

test('S4: a record the reader cannot see is a diagnostic, not a silent gap', async () => {
	const { data, http, calls } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }] } });

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_RECORD_UNREADABLE');
		assert.match(error.message, /1 of 2 records/);
		assert.match(error.message, /r2/);
		assert.match(error.message, /permissions/);
		return true;
	});

	assert.equal(calls.length, 0);
});

test('S7: an unreadable first record is reported by its own id, not shifted onto the next one', async () => {
	const { data, http, calls } = deps({ config: { records: [{ id: 'r2', title: 'Dos' }] } });

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_RECORD_UNREADABLE');
		assert.match(error.message, /\(r1\)/);
		assert.doesNotMatch(error.message, /r2/);
		return true;
	});

	assert.equal(calls.length, 0);
});

test('S4: repeated ids are read and generated once', async () => {
	const { data, http } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] } });

	const result = await generate({ collection: 'invoices', ids: ['r1', 'r1', 'r2'] }, { data, http });

	assert.equal(result.count, 2);
	assert.deepEqual(data.calls.records, [{ collection: 'invoices', ids: ['r1', 'r2'] }]);
});

test('S4/S23: the batch setting can only reduce the limit and refuses a larger selection before any template or record read', async () => {
	const { data, http, calls } = deps({
		config: { settings: settings({ batch_size: 2 }), records: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] },
	});

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1', 'r2', 'r3'] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
		assert.match(error.message, /3 records/);
		assert.match(error.message, /limit is 2/);
		return true;
	});

	assert.deepEqual(data.calls.templatesForCollection, [], 'no template is read above the configured cap');
	assert.deepEqual(data.calls.records, []);
	assert.equal(calls.length, 0);
});

test('S23: 100 records are accepted under the default hard ceiling and 101 are refused before any read', async () => {
	const ids = Array.from({ length: 101 }, (unused, index) => `r${index + 1}`);
	const records = ids.map((id) => ({ id, title: `Record ${id}` }));

	const accepted = deps({ config: { records: records.slice(0, 100) } });
	const result = await generate({ collection: 'invoices', ids: ids.slice(0, 100) }, { data: accepted.data, http: accepted.http });

	assert.equal(result.count, 100);
	assert.equal(result.contentType, 'application/zip');
	assert.equal(result.filename, 'acme-100-documents.zip');
	assert.equal(accepted.calls.length, 100);

	const refused = deps({ config: { records } });
	await assert.rejects(() => generate({ collection: 'invoices', ids }, { data: refused.data, http: refused.http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
		assert.match(error.message, /selected 101 records/);
		assert.match(error.message, /limit is 100/);
		return true;
	});

	assert.deepEqual(refused.data.calls.templatesForCollection, [], 'no template is read above the hard ceiling');
	assert.deepEqual(refused.data.calls.records, [], 'no record is read above the hard ceiling');
	assert.equal(refused.calls.length, 0, 'nothing reaches the engine');
});

test('S4: missing settings and a missing engine URL are actionable configuration errors', async () => {
	const noSettings = fakeDataPort({ settings: null });

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data: noSettings, http: fakeHttp().http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /pdf_settings/);
		return true;
	});

	// An empty engine URL is now refused by the settings boundary (S12) instead of by the
	// URL resolver: same field, same fix, a code that names which boundary rejected it.
	const noUrl = fakeDataPort({ settings: settings({ gotenberg_url: '' }) });

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data: noUrl, http: fakeHttp().http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_SETTINGS_INVALID');
		assert.match(error.message, /gotenberg_url/);
		return true;
	});
});

test('S4: an empty selection is refused instead of producing an empty archive', async () => {
	const { data, http } = deps();

	await assert.rejects(() => generate({ collection: 'invoices', ids: [] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_NO_RECORDS');
		return true;
	});
});

test('S4: a failing conversion discards the whole run', async () => {
	let index = 0;
	const transport = fakeHttp(() => {
		index += 1;

		return index === 2 ? { status: 500, ok: false, traceId: 'trace-9', message: 'chromium crashed' } : { bytes: pdfBytes('one') };
	});

	const { data, http } = deps({
		data: dataWithTheme({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] }),
		transport,
	});

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.match(error.message, /trace id: trace-9/);
		assert.match(error.message, /record r2/);
		return true;
	});

	assert.equal(transport.calls.length, 2, 'the run stops at the failing record');
	assert.ok(
		transport.calls.every((call) => !call.url.endsWith('/pipe')),
		'nothing is merged',
	);
});

test('S4: the operator suffix override renames the delivered file', async () => {
	const { data, http } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }] } });

	const result = await generate({ collection: 'invoices', ids: ['r1'], filenameSuffix: 'contrato' }, { data, http });

	assert.equal(result.filename, 'acme-contrato.pdf');
});

test('S10: header and footer are rendered per record inside index.html, not as extra parts', async () => {
	const template = {
		...TEMPLATE,
		header_html: '<header>{{ $title }} — {{ $company }}</header>',
		footer_html: '<footer>{{ $title }}</footer>',
	};
	const { data, http, calls } = deps({
		data: dataWithTheme({
			templatesForCollection: [template],
			records: [{ id: 'r1', title: 'Uno', company: '<b>ACME</b>' }],
		}),
	});

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.deepEqual(filenames(calls[0].parts).filter(Boolean), ['index.html', 'global.css', 'template.css'], 'no extra multipart parts');

	const html = partText(filePart(calls[0].parts, 'index.html'));
	const header = html.indexOf('<div class="pdf-studio-header">');
	const body = html.indexOf('<h1>Uno</h1>');
	const footer = html.indexOf('<div class="pdf-studio-footer">');

	assert.ok(header >= 0 && header < body && body < footer, 'header, then body, then footer');
	assert.match(html, /<header>Uno — &lt;b&gt;ACME&lt;\/b&gt;<\/header>/, 'header fields are rendered and escaped');
	assert.match(html, /<footer>Uno<\/footer>/, 'footer fields are rendered per record');
});

test('S10: a null header and footer do not block generation', async () => {
	const template = { ...TEMPLATE, header_html: null, footer_html: null };
	const { data, http, calls } = deps({
		data: dataWithTheme({ templatesForCollection: [template], records: [{ id: 'r1', title: 'Uno' }] }),
	});

	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.equal(result.count, 1);
	assert.doesNotMatch(partText(filePart(calls[0].parts, 'index.html')), /pdf-studio-header|pdf-studio-footer/);
});

test('S13: the font tree is scanned once per run and sent with every document', async () => {
	const fonts = fakeFontTree({ inter: ['inter-variable.ttf'], lato: ['lato-bold.ttf'] });
	const { data, http, calls } = deps({
		config: {
			records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }],
			// Only named families are sent (S19).
			templatesForCollection: [{ ...TEMPLATE, css: `${TEMPLATE.css} h1{font-family:Inter} p{font-family:Lato}` }],
		},
		fonts: { fs: fonts },
	});

	const result = await generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http, fonts: { fs: fonts } });

	assert.equal(result.count, 2);
	assert.deepEqual(fonts.calls.list, ['fonts', 'fonts/inter', 'fonts/lato'], 'the tree is read once for the whole run');

	for (const call of calls) {
		assert.deepEqual(filenames(call.parts).filter(Boolean), [
			'index.html',
			'global.css',
			'template.css',
			'fonts.css',
			'inter-variable.ttf',
			'lato-bold.ttf',
		]);
	}

	const css = partText(filePart(calls[0].parts, 'fonts.css'));

	assert.match(css, /--font-inter: "Inter";/);
	assert.match(css, /@font-face/);
	assert.match(partText(filePart(calls[0].parts, 'index.html')), /href="fonts\.css"/);
	assert.equal(filePart(calls[0].parts, 'inter-variable.ttf').type, 'font/ttf');
});

test('S13: a theme that names a delivered font reaches the engine', async () => {
	const template = { ...TEMPLATE, theme: 3 };
	const fonts = { fs: fakeFontTree({ inter: ['inter-variable.ttf'] }) };
	const { data, http, calls } = deps({
		data: fakeDataPort({
			templatesForCollection: [template],
			themesById: { 3: { id: 3, name: 'Custom', css: 'body { font-family: var(--font-inter, "Inter"); }' } },
			records: [{ id: 'r1', title: 'Uno' }],
		}),
	});

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http, fonts });

	assert.ok(filePart(calls[0].parts, 'inter-variable.ttf'), 'the binary is sent');
});

test('S13: a missing fonts/ directory sends no font part and does not fail the run', async () => {
	const { data, http, calls } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }] } });
	const fonts = { fs: fakeFontTree({}, { missingRoot: true }) };

	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data, http, fonts });

	assert.equal(result.count, 1);
	assert.deepEqual(filenames(calls[0].parts).filter(Boolean), ['index.html', 'global.css', 'template.css']);
	assert.doesNotMatch(partText(filePart(calls[0].parts, 'index.html')), /fonts\.css/);
});

test('S13: a run without a font port sends no font part', async () => {
	const { data, http, calls } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }] } });

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.deepEqual(filenames(calls[0].parts).filter(Boolean), ['index.html', 'global.css', 'template.css']);
});

test('L16: a font name shared by two families fails the run before anything is sent', async () => {
	const { data, http, calls } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }] } });
	const fonts = { fs: fakeFontTree({ lato: ['regular.ttf'], poppins: ['regular.ttf'] }) };

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http, fonts }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_FONT_CONFLICT');
		assert.match(error.message, /regular\.ttf/);
		return true;
	});

	assert.deepEqual(calls, [], 'no conversion is attempted');
});

test('S14: a missing collection is reported in the requester locale', async () => {
	const { data, http } = deps();

	const english = await rejection(() => generate({ collection: '  ', ids: ['r1'] }, { data, http }));
	const spanish = inLocale(await rejection(() => generate({ collection: '  ', ids: ['r1'] }, { data, http })), 'es-MX');
	const unknown = inLocale(await rejection(() => generate({ collection: '  ', ids: ['r1'] }, { data, http })), 'pt-BR');

	assert.equal(english.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.match(english.message, /No collection was given: generation needs the collection the selected records belong to\./);
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.match(spanish.message, /No se indicó ninguna colección: la generación necesita la colección/);
	assert.doesNotMatch(spanish.message, /No collection was given/);
	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
	assert.deepEqual(data.calls.records, [], 'nothing is read');
	assert.equal(data.calls.settings, 0, 'the collection is checked before any read');
});

test('S14: a font name conflict is reported in the requester locale', () => {
	const first = 'fonts/lato/regular.ttf';
	const second = 'fonts/poppins/regular.ttf';
	const english = fontConflict('regular.ttf', first, second);
	const spanish = inLocale(fontConflict('regular.ttf', first, second), 'es-MX');
	const unknown = inLocale(fontConflict('regular.ttf', first, second), 'ja-JP');

	assert.equal(english.code, 'PDF_STUDIO_FONT_CONFLICT');
	assert.match(english.message, /^Two font files are named "regular\.ttf": fonts\/lato\/regular\.ttf and fonts\/poppins\/regular\.ttf\./);
	assert.match(english.message, /Nothing was converted\.$/);
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.match(spanish.message, /^Dos archivos de fuente se llaman "regular\.ttf": fonts\/lato\/regular\.ttf y fonts\/poppins\/regular\.ttf\./);
	assert.match(spanish.message, /No se convirtió nada\.$/);
	assert.doesNotMatch(spanish.message, /Two font files/);
	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
});

test('S14: a missing pdf_settings row is reported in the requester locale', async () => {
	const data = fakeDataPort({ settings: null });
	const http = fakeHttp().http;

	const english = await rejection(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http }));
	const spanish = inLocale(await rejection(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http })), 'es-MX');
	const unknown = inLocale(await rejection(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http })), 'fr-FR');

	assert.equal(english.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.equal(
		english.message,
		'pdf_settings has no row. Open PDF Settings in the content module, enter the Gotenberg URL and save; no restart is needed.',
	);
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.equal(
		spanish.message,
		'pdf_settings no tiene ninguna fila. Abre Ajustes de PDF en el módulo de contenido, escribe la URL de Gotenberg y guarda; no hace falta reiniciar.',
	);
	assert.doesNotMatch(spanish.message, /has no row/, 'the Spanish message is not the English one');
	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
	assert.equal(data.calls.records.length, 0, 'nothing is read without a settings row');
});

test('S14: a font conflict found during generation follows the requester locale', async () => {
	const { data, http, calls } = deps({ config: { records: [{ id: 'r1', title: 'Uno' }] } });
	const conflicting = () => ({ fs: fakeFontTree({ lato: ['regular.ttf'], poppins: ['regular.ttf'] }) });

	const english = await rejection(() =>
		generate({ collection: 'invoices', ids: ['r1'] }, { data, http, fonts: conflicting() }),
	);
	const spanish = inLocale(await rejection(() =>
		generate({ collection: 'invoices', ids: ['r1'] }, { data, http, fonts: conflicting() }),
	), 'es-MX');

	assert.equal(english.code, 'PDF_STUDIO_FONT_CONFLICT');
	assert.match(english.message, /^Two font files are named "regular\.ttf": fonts\/lato\/regular\.ttf and fonts\/poppins\/regular\.ttf\./);
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.equal(
		spanish.message,
		'Dos archivos de fuente se llaman "regular.ttf": fonts/lato/regular.ttf y fonts/poppins/regular.ttf. El documento referencia una fuente por su nombre de archivo únicamente, así que renombra uno de ellos y vuelve a ejecutar la generación. No se convirtió nada.',
	);
	assert.doesNotMatch(spanish.message, /Two font files/);
	assert.deepEqual(calls, [], 'no conversion is attempted');
});

test('S14: an engine failure follows the requester locale and quotes the engine detail', async () => {
	const answer = { status: 500, ok: false, traceId: 'trace-9', bytes: new Uint8Array(), message: 'chromium crashed' };
	const transport = fakeHttp(() => answer);
	const { data } = deps({
		config: { records: [{ id: 'r1', title: 'Uno' }] },
		transport,
	});

	const english = await rejection(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http: transport.http }));
	const spanish = inLocale(await rejection(() =>
		generate({ collection: 'invoices', ids: ['r1'] }, { data, http: transport.http }),
	), 'es-MX');
	const unknown = inLocale(await rejection(() =>
		generate({ collection: 'invoices', ids: ['r1'] }, { data, http: transport.http }),
	), 'sv-SE');

	assert.equal(english.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.match(english.message, /^Gotenberg rejected record r1: status 500\. chromium crashed\. \(trace id: trace-9\)$/);
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.match(spanish.message, /^PDF Studio no pudo completar la conversión: /, 'the frame is in Spanish');
	assert.match(spanish.message, /status 500/, 'the engine status is quoted as it arrived');
	assert.match(spanish.message, /trace id: trace-9/, 'the trace id survives the translation');
	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
});

test('S34: default settings leave the conversion and merge requests byte-for-byte unchanged', async () => {
	const { data, http, calls } = deps({
		config: { records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] },
	});

	await generate({ collection: 'invoices', ids: ['r1', 'r2'], output: 'merged' }, { data, http });

	assert.deepEqual(stagesOf(calls[0]), [titled('acme-Uno')], 'no settings stage on a conversion with default settings');
	assert.deepEqual(stagesOf(calls[1]), [titled('acme-Dos')]);
	assert.deepEqual(stagesOf(calls[2]), [{ op: 'merge' }, titled('acme-2-documents')]);
});

test('S34: color_mode "color" and optimize false keep the requests unchanged', async () => {
	const { data, http, calls } = deps({
		config: {
			settings: settings({ color_mode: 'color', optimize: false, optimize_passes: { dedup: false } }),
			records: [{ id: 'r1', title: 'Uno' }],
		},
	});

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.deepEqual(stagesOf(calls[0]), [titled('acme-Uno')]);
});

test('S34: color_mode "gray" adds the convert-colors stage to every conversion', async () => {
	const { data, http, calls } = deps({
		config: {
			settings: settings({ color_mode: 'gray' }),
			records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }],
		},
	});

	await generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http });

	assert.deepEqual(stagesOf(calls[0]), [{ op: 'convert-colors', target: 'gray' }, titled('acme-Uno')]);
	assert.deepEqual(stagesOf(calls[1]), [{ op: 'convert-colors', target: 'gray' }, titled('acme-Dos')]);
});

test('S34: optimize true sends all five passes as true when optimize_passes is absent, null or empty', async () => {
	const expected = [
		{
			op: 'optimize',
			objectStreams: true,
			dedup: true,
			recompressImages: true,
			compressStreams: true,
			subsetFonts: true,
		},
	];

	for (const passes of [undefined, null, {}]) {
		const { data, http, calls } = deps({
			config: {
				settings: settings({ optimize: true, ...(passes === undefined ? {} : { optimize_passes: passes }) }),
				records: [{ id: 'r1', title: 'Uno' }],
			},
		});

		await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

		assert.deepEqual(stagesOf(calls[0]), [...expected, titled('acme-Uno')], JSON.stringify(passes));
	}
});

test('S34: an explicit false pass travels and an absent or null pass stays true', async () => {
	const { data, http, calls } = deps({
		config: {
			settings: settings({ optimize: true, optimize_passes: { object_streams: false, dedup: null, subset_fonts: false } }),
			records: [{ id: 'r1', title: 'Uno' }],
		},
	});

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.deepEqual(stagesOf(calls[0]), [
		{
			op: 'optimize',
			objectStreams: false,
			dedup: true,
			recompressImages: true,
			compressStreams: true,
			subsetFonts: false,
		},
		titled('acme-Uno'),
	]);
});

test('S34: a merged run carries the settings stages after the merge stage', async () => {
	const { data, http, calls } = deps({
		config: {
			settings: settings({ color_mode: 'gray', optimize: true }),
			records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }],
		},
	});

	await generate({ collection: 'invoices', ids: ['r1', 'r2'], output: 'merged' }, { data, http });

	const optimize = {
		op: 'optimize',
		objectStreams: true,
		dedup: true,
		recompressImages: true,
		compressStreams: true,
		subsetFonts: true,
	};

	assert.deepEqual(stagesOf(calls[0]), [{ op: 'convert-colors', target: 'gray' }, optimize, titled('acme-Uno')]);
	assert.deepEqual(stagesOf(calls[2]), [{ op: 'merge' }, { op: 'convert-colors', target: 'gray' }, optimize, titled('acme-2-documents')]);
});

function sizedPdf(byteLength) {
	return { length: 5, byteLength, 0: 0x25, 1: 0x50, 2: 0x44, 3: 0x46, 4: 0x2d };
}

function abortError(name = 'AbortError') {
	return Object.assign(new Error('The operation was aborted'), { name });
}

test('S1: first conversion failure aborts the other in-flight conversions and keeps the first error', async () => {
	const total = 5;
	const records = Array.from({ length: total }, (unused, index) => ({ id: `r${index + 1}`, title: `Record ${index + 1}` }));
	const calls = [];
	let failFirst;

	const http = ({ signal }) => {
		const index = calls.length;
		calls.push({ signal });

		if (index === 0) {
			return new Promise((resolve, reject) => {
				failFirst = () => reject(new Error('first conversion failure'));
			});
		}

		if (index === 1) failFirst();

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => resolve({ status: 200, ok: true, traceId: null, bytes: pdfBytes('late'), message: '' }), 25);

			signal.addEventListener(
				'abort',
				() => {
					clearTimeout(timer);
					reject(abortError());
				},
				{ once: true },
			);
		});
	};
	const { data } = deps({ config: { records } });

	const error = await rejection(() => generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http }));

	assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.match(error.name, /first conversion failure/);
	assert.doesNotMatch(error.message, /operation was aborted/);
	assert.equal(calls.length, MAX_CONCURRENT_CONVERSIONS, 'no conversion starts after the first failure');
	assert.ok(calls.slice(1).every((call) => call.signal.aborted), 'every other in-flight conversion is cancelled');
});

test('S1: an external abort signal cancels pending conversions and starts no more', async () => {
	const controller = new AbortController();
	const records = [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }];
	const calls = [];
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});

	const http = ({ signal }) => {
		calls.push({ signal });

		if (calls.length === records.length) markStarted();

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => resolve({ status: 200, ok: true, traceId: null, bytes: pdfBytes('late'), message: '' }), 50);

			signal.addEventListener(
				'abort',
				() => {
					clearTimeout(timer);
					reject(abortError());
				},
				{ once: true },
			);
		});
	};
	const { data } = deps({ config: { records } });
	const pending = rejection(() =>
		generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http, signal: controller.signal }),
	);

	await started;
	controller.abort();

	const error = await pending;

	assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.equal(calls.length, records.length, 'no conversion starts after the abort');
	assert.ok(calls.every((call) => call.signal.aborted), 'every pending conversion sees the abort');
});

test('S1: a multi-record run refuses more than 128 MiB of converted PDFs with a localized diagnostic', async () => {
	const records = [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }];
	const half = Math.floor(MAX_BATCH_PDF_BYTES / 2) + 1;

	for (const [locale, pattern] of [
		[undefined, /Reduce the selection|smaller batches/],
		['es-MX', /Reduce la selección|lotes más pequeños/],
	]) {
		const { data, http } = deps({
			config: { records },
			transport: fakeHttp(() => ({ bytes: sizedPdf(half) })),
		});
		const error = inLocale(await rejection(() =>
			generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http }),
		), locale);

		assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
		assert.match(error.message, new RegExp(`${MAX_BATCH_PDF_MIB} MiB`));
		assert.match(error.message, pattern);
	}
});

test('S1: the multi-record PDF budget does not apply to a single record', async () => {
	const oversized = sizedPdf(MAX_BATCH_PDF_BYTES + 1);
	const { data, http } = deps({
		config: { records: [{ id: 'r1', title: 'Uno' }] },
		transport: fakeHttp(() => ({ bytes: oversized })),
	});
	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.equal(result.count, 1);
	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.bytes, oversized);
});

test('S1: shared theme CSS is read and validated once for the whole multi-record run', async () => {
	const records = [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }];
	let reads = 0;
	const theme = {
		id: 3,
		name: 'Once',
		get css() {
			reads += 1;

			return reads === 1 ? 'body { color: black; }' : 'body { background: url("https://cdn.example/late.png"); }';
		},
	};
	const transport = fakeHttp();
	const data = fakeDataPort({
		templatesForCollection: [TEMPLATE],
		themesById: { 3: theme },
		records,
	});

	const result = await generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http: transport.http });

	assert.equal(result.count, 2);
	assert.equal(reads, 1, 'the shared theme stylesheet is read once');
	assert.equal(transport.calls.length, 2);
});

test('S1: an inline style on a later record is still validated after shared stylesheets were checked', async () => {
	const template = {
		...TEMPLATE,
		html: '{{#if $unsafe}}<p style="background-image:url(https://cdn.example/late.png)">x</p>{{else}}<p>safe</p>{{/if}}',
	};
	const transport = fakeHttp();
	const { data, http } = deps({
		config: {
			templatesForCollection: [template],
			records: [{ id: 'r1', title: 'Uno', unsafe: false }, { id: 'r2', title: 'Dos', unsafe: true }],
		},
		transport,
	});

	await assert.rejects(
		() => generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data, http }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_REMOTE_RESOURCE');
			return true;
		},
	);
	assert.equal(transport.calls.length, 0, 'validation finishes before any conversion');
});

test('S28: an unusable optimize_passes never stops a generation, which runs every pass', async () => {
	for (const optimize_passes of ['all', 3, true, [1, 2]]) {
		const { data, http, calls } = deps({
			config: { settings: settings({ optimize: true, optimize_passes }), records: [{ id: 'r1', title: 'Uno' }] },
		});

		await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

		const stages = JSON.parse(partText(calls[0].parts.find((part) => part.name === 'stages')));

		assert.deepEqual(
			stages.find((stage) => stage.op === 'optimize'),
			{ op: 'optimize', objectStreams: true, dedup: true, recompressImages: true, compressStreams: true, subsetFonts: true },
			JSON.stringify(optimize_passes),
		);
	}
});

test('S33: a malformed quality setting is refused at the settings boundary before any read', async () => {
	const cases = [
		{ override: { color_mode: 'sepia' }, field: /color_mode/ },
		{ override: { optimize: 'yes' }, field: /optimize/ },
	];

	for (const { override, field } of cases) {
		const { data, http, calls } = deps({
			config: { settings: settings(override), records: [{ id: 'r1', title: 'Uno' }] },
		});

		await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http }), (error) => {
			assert.equal(error.code, 'PDF_STUDIO_SETTINGS_INVALID');
			assert.match(error.message, field);
			return true;
		});

		assert.deepEqual(data.calls.templatesForCollection, [], 'no template is read for a malformed settings row');
		assert.deepEqual(data.calls.records, [], 'no record is read for a malformed settings row');
		assert.equal(calls.length, 0, 'nothing reaches the engine');
	}
});

function htmlOf(call) {
	const part = call.parts.find((entry) => entry.filename === 'index.html');

	assert.ok(part, 'the conversion carries index.html');

	return new TextDecoder().decode(part.bytes);
}

function zipEntries(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const entries = [];
	let offset = 0;

	while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
		const size = view.getUint32(offset + 18, true);
		const nameLength = view.getUint16(offset + 26, true);
		const extraLength = view.getUint16(offset + 28, true);
		const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
		const start = offset + 30 + nameLength + extraLength;

		entries.push({ name, bytes: bytes.slice(start, start + size) });
		offset = start + size;
	}

	return entries;
}

function harness(config = {}, respond = () => undefined) {
	const data = fakeDataPort({ themesById: THEME, templatesForCollection: [TEMPLATE], records: [], ...config });
	const transport = fakeHttp(respond);

	return { data, http: transport.http, calls: transport.calls };
}

test('S1: the first failure cancels peers and preserves the timeout error', async () => {
	const records = Array.from({ length: MAX_CONCURRENT_CONVERSIONS + 1 }, (unused, index) => ({
		id: `r${index + 1}`,
		title: `Record ${index + 1}`,
	}));
	const calls = [];
	const http = ({ signal }) => {
		const index = calls.length;

		calls.push({ signal });

		if (index === 0) return Promise.reject(abortError('TimeoutError'));

		return new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(abortError()), { once: true });
		});
	};
	const { data } = harness({ records });

	const error = await rejection(() =>
		generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http }),
	);

	assert.equal(error.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
	assert.match(error.message, /did not answer within 30 seconds/);
	assert.match(error.message, /record r1/);
	assert.doesNotMatch(error.message, /failed before an answer arrived/, 'the peer cancellation never replaces the first error');
	assert.equal(calls.length, MAX_CONCURRENT_CONVERSIONS, 'no conversion starts after the first failure');
	assert.ok(calls.slice(1).every((call) => call.signal.aborted), 'every other in-flight conversion is cancelled');
});

test('S1: external cancellation cancels pending conversions and is not reported as a timeout', async () => {
	const controller = new AbortController();
	const records = Array.from({ length: MAX_CONCURRENT_CONVERSIONS + 1 }, (unused, index) => ({
		id: `r${index + 1}`,
		title: `Record ${index + 1}`,
	}));
	const calls = [];
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});
	const http = ({ signal }) => {
		calls.push({ signal });

		if (calls.length === MAX_CONCURRENT_CONVERSIONS) markStarted();

		return new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(abortError()), { once: true });
		});
	};
	const { data } = harness({ records });
	const pending = rejection(() =>
		generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http, signal: controller.signal }),
	);

	await started;
	controller.abort();

	const error = await pending;

	assert.equal(calls.length, MAX_CONCURRENT_CONVERSIONS, 'no conversion starts after the abort');
	assert.ok(calls.every((call) => call.signal.aborted), 'every pending conversion sees the abort');
	assert.notEqual(error.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
	assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.doesNotMatch(error.message, /did not answer within|\bseconds\b/, 'external cancellation is not reported as a timeout');
});

/** Real, iterable PDF-looking bytes whose reported length is the budget size. */
function bytesPdf(byteLength) {
	const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

	Object.defineProperty(bytes, 'byteLength', { value: byteLength, configurable: true });

	return bytes;
}

test('S1: the 128 MiB multi-record PDF budget is inclusive, localized, enforced before merge or ZIP, and exempt for one record', async () => {
	assert.equal(MAX_BATCH_PDF_MIB, 128);
	const records = [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }];
	const half = MAX_BATCH_PDF_BYTES / 2;

	const within = harness({ records }, () => ({ bytes: bytesPdf(half) }));
	const accepted = await generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data: within.data, http: within.http });

	assert.equal(accepted.count, 2, 'exactly 128 MiB is inside the inclusive budget');
	assert.equal(accepted.contentType, 'application/zip');
	assert.equal(within.calls.length, 2);

	const english = 'This multi-record run converted more than 128 MiB of PDFs in total. Reduce the selection or split it into smaller batches and try again; nothing was delivered.';
	const spanish = 'Esta ejecución con varios registros convirtió más de 128 MiB de PDF en total. Reduce la selección o divídela en lotes más pequeños y vuelve a intentarlo; no se entregó nada.';

	for (const [locale, output, expected] of [
		[undefined, 'merged', english],
		['es-MX', 'merged', spanish],
		[undefined, 'zip', english],
	]) {
		const over = harness({ records }, () => ({ bytes: bytesPdf(half + 1) }));
		const error = inLocale(await rejection(() =>
			generate(
				{ collection: 'invoices', ids: ['r1', 'r2'], output },
				{ data: over.data, http: over.http },
			),
		), locale);

		assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE', String(output));
		assert.equal(error.message, expected, 'the localized batch-size diagnostic is exact');
		assert.equal(over.calls.length, 2, 'no request is sent after the two conversions');
		assert.ok(
			over.calls.every((call) => call.url.endsWith('/forms/chromium/convert/html')),
			'the merge step never starts for an over-budget selection',
		);
	}

	const oversized = bytesPdf(MAX_BATCH_PDF_BYTES + 1);
	const single = harness({ records: [records[0]] }, () => ({ bytes: oversized }));
	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data: single.data, http: single.http });

	assert.equal(result.count, 1);
	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.bytes, oversized, 'a single-record download is bounded only by the per-response ceiling');
});

test('S1: ordered ZIP and merge keep per-record payloads after composed HTML references are cleared', async () => {
	const titles = ['Uno', 'Dos', 'Tres'];
	const records = titles.map((title, index) => ({ id: `r${index + 1}`, title }));
	const respond = (call) => {
		if (call.url.endsWith('/forms/pdf/pipe')) return { bytes: pdfBytes('merged') };

		const html = htmlOf(call);
		const marker = titles.find((title) => html.includes(`<h1>${title}</h1>`));

		assert.ok(marker, 'each conversion carries its own record body');

		return { bytes: pdfBytes(marker) };
	};
	const ids = records.map((record) => record.id);

	const zipped = harness({ records }, respond);
	const zip = await generate({ collection: 'invoices', ids }, { data: zipped.data, http: zipped.http });

	assert.equal(zip.contentType, 'application/zip');

	const entries = zipEntries(zip.bytes);

	assert.deepEqual(entries.map((entry) => entry.name), ['0001.pdf', '0002.pdf', '0003.pdf']);
	entries.forEach((entry, index) => {
		assert.deepEqual([...entry.bytes], [...pdfBytes(titles[index] ?? '')], `ZIP entry ${index + 1} keeps its payload`);
	});

	const merged = harness({ records }, respond);
	const result = await generate({ collection: 'invoices', ids, output: 'merged' }, { data: merged.data, http: merged.http });

	assert.equal(result.contentType, 'application/pdf');
	assert.deepEqual([...result.bytes], [...pdfBytes('merged')]);

	const mergeCall = merged.calls.at(-1);

	assert.ok(mergeCall?.url.endsWith('/forms/pdf/pipe'), 'the last request is the merge');

	const files = mergeCall.parts.filter((part) => /^\d{4}\.pdf$/.test(part.filename));

	assert.deepEqual(files.map((part) => part.filename), ['0001.pdf', '0002.pdf', '0003.pdf']);
	files.forEach((part, index) => {
		assert.deepEqual([...part.bytes], [...pdfBytes(titles[index] ?? '')], `merge part ${index + 1} keeps its payload`);
	});

	const stages = mergeCall.parts.find((part) => part.name === 'stages');

	assert.equal(new TextDecoder().decode(stages?.bytes), JSON.stringify([{ op: 'merge' }, titled('acme-3-documents')]));
});

async function indexOf(form) {
	for (const [name, value] of form.entries()) {
		if (name !== 'files' || typeof value === 'string' || value.name !== 'index.html') continue;
		const match = /Record (\d+)/.exec(new TextDecoder().decode(new Uint8Array(await value.arrayBuffer())));
		if (match) return Number(match[1]);
	}
	throw new Error('index.html not found');
}

const dataWith = (config = {}) => fakeDataPort({ themesById: THEME, templatesForCollection: [TEMPLATE], records: [], ...config });

test('S28: out-of-order completions keep order/bytes; failure stops scheduling', async () => {
	const rows = Array.from({ length: MAX_CONCURRENT_CONVERSIONS + 4 }, (u, i) => ({ id: `r${i + 1}`, title: `Record ${i}` }));
	let active = 0, peak = 0;
	const http = async ({ form }) => {
		const index = await indexOf(form);
		active += 1; peak = Math.max(peak, active);
		await new Promise((resolve) => setTimeout(resolve, (rows.length - 1 - index) * 2 + 1));
		active -= 1;
		return { status: 200, ok: true, traceId: null, bytes: pdfBytes(`pdf-${index}`), message: '' };
	};
	const result = await generate({ collection: 'invoices', ids: rows.map((r) => r.id) }, { data: dataWith({ records: rows }), http });
	assert.equal(peak, MAX_CONCURRENT_CONVERSIONS);
	const entries = zipEntries(result.bytes);
	assert.deepEqual(entries.map((e) => e.name), rows.map((u, i) => `${String(i + 1).padStart(4, '0')}.pdf`));
	entries.forEach((entry, i) => assert.deepEqual([...entry.bytes], [...pdfBytes(`pdf-${i}`)]));

	let started = 0;
	const failing = async ({ form }) => {
		const index = await indexOf(form);
		started += 1;
		await new Promise((resolve) => setTimeout(resolve, index === 2 ? 1 : 30));
		if (index === 2) throw new Error('connection reset');
		return { status: 200, ok: true, traceId: null, bytes: pdfBytes('ok'), message: '' };
	};
	await assert.rejects(
		() => generate({ collection: 'invoices', ids: rows.map((r) => r.id) }, { data: dataWith({ records: rows }), http: failing }),
		(error) => error.code === 'PDF_STUDIO_ENGINE_FAILED' && /record r3/.test(error.message),
	);
	assert.equal(started, MAX_CONCURRENT_CONVERSIONS);
});

test('S32: batch ceiling trusts validated batch_size and falls back only when absent', async () => {
	const rows = Array.from({ length: 101 }, (u, i) => ({ id: `r${i + 1}`, title: `Record ${i}` }));
	const run = async (batchSize, count, omit = false) => {
		const row = settings();
		if (omit) delete row.batch_size; else row.batch_size = batchSize;
		const data = fakeDataPort({ settings: row, themesById: THEME, templatesForCollection: [TEMPLATE], records: rows.slice(0, count) });
		const transport = fakeHttp();
		try {
			const result = await generate({ collection: 'invoices', ids: rows.slice(0, count).map((r) => r.id) }, { data, http: transport.http });
			return { ok: true, count: result.count, http: transport.calls.length, settingsReads: data.calls.settings };
		} catch (error) {
			return { ok: false, code: error.code, templates: data.calls.templatesForCollection.length, records: data.calls.records.length, http: transport.calls.length };
		}
	};
	assert.deepEqual(await run(null, 100), { ok: true, count: 100, http: 100, settingsReads: 1 });
	assert.deepEqual(await run(undefined, 101, true), { ok: false, code: 'PDF_STUDIO_BATCH_TOO_LARGE', templates: 0, records: 0, http: 0 });
	assert.deepEqual(await run(5, 5), { ok: true, count: 5, http: 5, settingsReads: 1 });
	assert.equal((await run(5, 6)).code, 'PDF_STUDIO_BATCH_TOO_LARGE');
	for (const invalid of [0, 1.5, 101]) assert.equal((await run(invalid, 1)).code, 'PDF_STUDIO_SETTINGS_INVALID');
});

/** Conversions answer at once; merges are held until the test releases them, and honor abort. */
function heldMerges() {
	const held = [];
	const state = { merges: 0, running: 0, peak: 0 };
	const answer = (bytes) => ({ status: 200, ok: true, traceId: null, bytes, message: '' });
	const http = async ({ url, signal }) => {
		if (!url.endsWith('/forms/pdf/pipe')) return answer(pdfBytes('one'));

		state.merges += 1;
		state.running += 1;
		state.peak = Math.max(state.peak, state.running);

		try {
			await new Promise((resolve, reject) => {
				held.push(resolve);
				signal?.addEventListener('abort', () => reject(abortError()), { once: true });
			});
		} finally {
			state.running -= 1;
		}

		return answer(pdfBytes('merged'));
	};

	return { http, held, state };
}

function mergeRun(http, signal) {
	const data = dataWithTheme({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1', title: 'a' }, { id: 'r2', title: 'b' }] });

	return generate({ collection: 'invoices', ids: ['r1', 'r2'], output: 'merged' }, { data, http, signal });
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 30));

async function releaseAll(engine, runs) {
	let done = false;
	const all = Promise.all(runs).finally(() => { done = true; });

	while (!done) {
		await new Promise((resolve) => setImmediate(resolve));
		engine.held.shift()?.();
	}

	return all;
}

test('S17: two merges run at once, eight wait and the next is refused as busy', async () => {
	const engine = heldMerges();
	const runs = Array.from({ length: 12 }, () => mergeRun(engine.http).then(() => 'ok', (error) => `${error.code} ${error.name}`));

	await pause();
	assert.equal(engine.state.merges, 2);

	const results = await releaseAll(engine, runs);
	assert.equal(engine.state.peak, 2);
	assert.equal(engine.state.merges, 10);
	assert.equal(results.filter((value) => value === 'ok').length, 10);
	assert.deepEqual(
		results.filter((value) => value !== 'ok'),
		Array(2).fill('PDF_STUDIO_ENGINE_BUSY PdfStudioError [engine:merge queue full]'),
	);
});

test('S17: a merge cancelled while waiting sends no request and holds no place', async () => {
	const engine = heldMerges();
	const runs = [mergeRun(engine.http), mergeRun(engine.http)];
	const controller = new AbortController();

	await pause();
	const cancelled = assert.rejects(mergeRun(engine.http, controller.signal), { name: 'AbortError' });
	await pause();
	controller.abort();
	await cancelled;
	assert.equal(engine.state.merges, 2);

	runs.push(mergeRun(engine.http));
	await releaseAll(engine, runs);
	assert.equal(engine.state.merges, 3);
});

test('S19: unreadable passes mark the result only when the optimizer runs, for one PDF, merged and ZIP', async () => {
	const records = [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }];
	const run = async (overrides, ids, output) => {
		const { data, http } = deps({ config: { settings: settings(overrides), records } });

		return generate({ collection: 'invoices', ids, output }, { data, http });
	};

	for (const [ids, output] of [[['r1'], null], [['r1'], 'preview'], [['r1', 'r2'], 'merged'], [['r1', 'r2'], 'zip']]) {
		assert.equal((await run({ optimize: true, unreadable_passes: true }, ids, output)).unreadablePasses, true, String(output));
		assert.equal('unreadablePasses' in await run({ optimize: false, unreadable_passes: true }, ids, output), false, String(output));
		assert.equal('unreadablePasses' in await run({ optimize: true }, ids, output), false, String(output));
	}
});
