import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { crc32, inflateSync } from 'node:zlib';

import { mountEndpoint } from '../../src/endpoint/index.ts';
import { markReady, resetReadiness } from '../../src/shared/readiness.ts';

const EDITOR = { user: 'u1', role: 'editor', admin: false };
const ADMIN = { user: 'a1', role: 'admin', admin: true };
const THEIR_FILE = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';

/** What the editor may read; an admin reads everything. */
const ALLOWED = {
	orders: ['id', 'number', 'total', 'status', 'placed_on', 'created_at', 'customer', 'lines', 'translations', 'vault'],
	customers: ['id', 'name', 'region'],
	order_lines: ['id', 'name', 'qty'],
	orders_translations: ['id', 'languages_code', 'note'],
	languages: ['code', 'name'],
	pdf_themes: '*',
	pdf_templates: '*',
};

const FIELDS = {
	orders: { id: 'integer', number: 'string', total: 'decimal', status: 'string', placed_on: 'date', created_at: 'timestamp', customer: 'integer', lines: 'alias', translations: 'alias', vault: 'integer', margin: 'decimal' },
	customers: { id: 'integer', name: 'string', region: 'integer', iban: 'string' },
	regions: { id: 'integer', title: 'string' },
	order_lines: { id: 'integer', name: 'string', qty: 'integer', order: 'integer' },
	orders_translations: { id: 'integer', languages_code: 'string', note: 'string', orders_id: 'integer' },
	languages: { code: 'string', name: 'string' },
	vaults: { id: 'integer', combination: 'string' },
};

const META = {
	'orders.status': { options: { choices: [{ value: 'paid', text: 'Paid', color: '#00aa00' }, { value: 'draft', text: 'Draft' }] } },
};

const relation = (collection, field, related, meta = {}) => ({ collection, field, related_collection: related, meta });

const SCHEMA = {
	collections: Object.fromEntries(Object.entries(FIELDS).map(([name, fields]) => [name, {
		primary: name === 'languages' ? 'code' : 'id',
		fields: Object.fromEntries(Object.entries(fields).map(([field, type]) => [field, { type, special: field === 'translations' ? ['translations'] : [] }])),
	}])),
	relations: [
		relation('orders', 'customer', 'customers'),
		relation('customers', 'region', 'regions'),
		relation('orders', 'vault', 'vaults'),
		relation('order_lines', 'order', 'orders', { one_field: 'lines' }),
		relation('orders_translations', 'orders_id', 'orders', { one_field: 'translations', junction_field: 'languages_code' }),
		relation('orders_translations', 'languages_code', 'languages'),
	],
};

const ORDER = {
	id: 1, number: 'A-1', total: '10.50', status: 'paid', placed_on: '2025-01-02', created_at: '2025-01-02T10:00:00Z', margin: '3.00',
	customer: { id: 2, name: 'Ada', region: 1, iban: 'DE00SECRET' },
	lines: [{ id: 1, name: 'Line', qty: 2 }],
	translations: [{ id: 1, languages_code: 'en-US', note: 'Hi' }],
	vault: 9,
};

function fakeHost({ records = [ORDER], settings = {} } = {}) {
	const writes = [];
	const allowed = (accountability, collection) => (!accountability || accountability.admin ? '*' : ALLOWED[collection]);
	const forbidden = () => Object.assign(new Error('forbidden'), { code: 'FORBIDDEN' });
	const rows = {
		pdf_settings: [{ gotenberg_url: 'http://gotenberg:3000', mcp_enabled: true, ...settings }],
		pdf_themes: [{ id: 3, name: 'Professional', css: 'body { color: #111; }' }],
		orders: records,
		languages: [{ code: 'en-US', name: 'English' }, { code: 'es-MX', name: 'Spanish' }],
	};
	const only = (row, fields) => (fields === '*' ? structuredClone(row) : Object.fromEntries(fields.filter((f) => f in row).map((f) => {
		const value = row[f];

		return [f, f === 'customer' && value ? only(value, ALLOWED.customers) : structuredClone(value)];
	})));

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.accountability = options.accountability;
		}

		list() {
			const fields = allowed(this.accountability, this.collection);

			if (!fields) throw forbidden();

			return (rows[this.collection] ?? []).map((row) => only(row, fields));
		}

		async readByQuery() {
			return this.list();
		}

		async readOne(id) {
			const row = this.list().find((each) => String(each.id) === String(id));

			if (!row) throw forbidden();

			return row;
		}

		async readMany(ids) {
			return this.list().filter((each) => ids.map(String).includes(String(each.id)));
		}

		async createOne() { writes.push(this.collection); }
		async updateOne() { writes.push(this.collection); }
	}

	class FieldsService {
		constructor(options) {
			this.accountability = options.accountability;
		}

		async readOne(collection, field) {
			const fields = allowed(this.accountability, collection);

			if (!fields || (fields !== '*' && !fields.includes(field)) || !(field in (FIELDS[collection] ?? {}))) throw forbidden();

			return { collection, field, type: FIELDS[collection][field], schema: { numeric_scale: 2 }, meta: META[`${collection}.${field}`] ?? null };
		}
	}

	class CollectionsService {
		async readOne() {
			return { meta: {} };
		}
	}

	class AssetsService {
		async getAsset() {
			throw forbidden();
		}
	}

	return {
		writes,
		services: { ItemsService, FieldsService, CollectionsService, AssetsService },
		database: {},
		getSchema: async () => SCHEMA,
		env: {},
		logger: { error: () => {}, warn: () => {} },
	};
}

/**
 * A real PDF: one page per size, in points, each with a black bar one third into the page
 * on page 1, two thirds on page 2 and so on.
 */
function pdf(sizes = [[595, 842], [595, 842]], { encrypted = false } = {}) {
	const objects = [
		'<</Type/Catalog/Pages 2 0 R>>',
		`<</Type/Pages/Count ${sizes.length}/Kids[${sizes.map((_, i) => `${3 + 2 * i} 0 R`).join(' ')}]>>`,
		...sizes.flatMap(([width, height], i) => {
			const draw = `0 0 0 rg 0 ${Math.round((height * (i + 1)) / 3)} ${width} ${Math.max(height / 20, 1)} re f`;

			return [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${width} ${height}]/Contents ${4 + 2 * i} 0 R>>`, `<</Length ${draw.length}>>stream\n${draw}\nendstream`];
		}),
	];
	if (encrypted) objects.push(`<</Filter/Standard/V 1/R 2/P -4/O<${'11'.repeat(32)}>/U<${'22'.repeat(32)}>>>`);

	let body = '%PDF-1.7\n';
	const offsets = objects.map((object, i) => {
		const offset = body.length;

		body += `${i + 1} 0 obj\n${object}\nendobj\n`;

		return offset;
	});
	const xref = body.length;
	const trailer = encrypted ? `/Encrypt ${objects.length} 0 R/ID[<00><00>]` : '';

	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
	body += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${xref}\n%%EOF\n`;

	return new TextEncoder().encode(body);
}

/** Decodes the RGB, unfiltered PNG the preview answers, checking its checksums. */
function png(image) {
	const bytes = Buffer.from(image.data, 'base64');
	const chunks = {};

	assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

	for (let at = 8; at < bytes.length;) {
		const length = bytes.readUInt32BE(at);
		const tagged = bytes.subarray(at + 4, at + 8 + length);

		assert.equal(bytes.readUInt32BE(at + 8 + length), crc32(tagged));
		chunks[tagged.subarray(0, 4).toString()] = tagged.subarray(4);
		at += 12 + length;
	}

	const width = chunks.IHDR.readUInt32BE(0);
	const height = chunks.IHDR.readUInt32BE(4);
	const raw = inflateSync(chunks.IDAT);

	assert.equal(raw.length, height * (1 + 3 * width));

	/** The color at the middle of the row that is this far down the page. */
	const at = (fraction) => {
		const row = Math.min(Math.floor(height * fraction), height - 1) * (1 + 3 * width);
		const x = row + 1 + 3 * Math.floor(width / 2);

		return raw.subarray(x, x + 3).toString('hex');
	};

	return { width, height, at };
}

/** Answers a PDF and records the calls. */
function fakeEngine({ delay = 0, bytes = pdf() } = {}) {
	const engine = { calls: [], running: 0, peak: 0 };

	engine.http = async ({ url, form, signal }) => {
		engine.calls.push({ url, form, signal });
		engine.peak = Math.max(engine.peak, ++engine.running);
		await new Promise((resolve) => setTimeout(resolve, delay));
		engine.running -= 1;

		return { status: 200, ok: true, traceId: null, bytes, message: '' };
	};

	return engine;
}

async function tool(name, args, { accountability = EDITOR, host = fakeHost(), engine = fakeEngine(), onSend } = {}) {
	const routes = new Map();
	const listeners = {};

	mountEndpoint({ all: (path, handler) => routes.set(path, handler), get() {} }, host, { fonts: null, http: engine.http });

	const response = {
		status(code) { response.statusCode = code; return response; },
		setHeader() {},
		on(event, listener) { listeners[event] = listener; },
		off() {},
		end(data) { response.text = String(data ?? ''); },
	};
	const done = routes.get('/mcp')({
		method: 'POST',
		headers: { authorization: 'Bearer t', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
		body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
		accountability,
	}, response);

	onSend?.(listeners);
	await done;

	// A disconnected client gets nothing.
	const json = response.text ? JSON.parse(response.text) : {};
	const content = json.result?.content ?? [];

	return {
		json,
		isError: json.result?.isError === true || json.error !== undefined,
		text: content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') || json.error?.message || '',
		image: content.find((c) => c.type === 'image'),
		engine,
		host,
	};
}

const draft = (body, extra = {}) => ({ collection: 'orders', body, theme: 3, ...extra });

test.beforeEach(() => markReady());
test.after(() => resetReadiness());

test('S5: describe_collection gives copyable markers by type, choices and relations', async () => {
	const { text, isError } = await tool('describe_collection', { collection: 'orders' });

	assert.equal(isError, false, text);

	for (const marker of [
		'{{ $number }}', '{{number $total 2}}', '{{date $placed_on}}', '{{datetime $created_at}}',
		'{{badge $status}}', 'paid=Paid (#00aa00)', 'draft=Draft',
		'{{#if $customer}}', '{{ $customer.name }}',
		'{{#each $lines}}', '{{ @item.name }}', '{{number @item.qty 0}}', '{{/each}}',
		'{{ $translations.note }}', '{{#each $translations}}', 'es-MX', 'one level',
	]) assert.ok(text.includes(marker), `${marker}\n${text}`);

	const admin = await tool('describe_collection', { collection: 'orders' }, { accountability: ADMIN });

	assert.match(admin.text, /customer\.region.*describe_collection\("regions"\)/);
});

test('S4: describe_collection shows nothing the requester cannot read', async () => {
	const editor = await tool('describe_collection', { collection: 'orders' });

	for (const hidden of ['margin', 'iban', 'vaults', 'combination', 'regions']) assert.ok(!editor.text.includes(hidden), `${hidden}\n${editor.text}`);

	const admin = await tool('describe_collection', { collection: 'orders' }, { accountability: ADMIN });

	for (const shown of ['margin', 'iban', 'combination']) assert.ok(admin.text.includes(shown), shown);

	const unreadable = await tool('describe_collection', { collection: 'vaults' });
	const absent = await tool('describe_collection', { collection: 'nothing' });

	assert.equal(unreadable.isError, true);
	assert.match(unreadable.text, /PDF_STUDIO_REQUEST_INVALID/);
	assert.equal(unreadable.text, absent.text);
});

test('S6: template_guide answers the skill files by topic', async () => {
	const root = new URL('../../skills/pdf-studio-templates/', import.meta.url);
	const list = await tool('template_guide', {});
	const references = (await readdir(new URL('references/', root))).map((file) => file.replace(/\.md$/, ''));

	for (const topic of ['overview', ...references]) assert.ok(list.text.includes(topic), topic);

	assert.ok(list.text.includes('references/syntax.md'));
	assert.equal((await tool('template_guide', { topic: 'syntax' })).text, await readFile(new URL('references/syntax.md', root), 'utf8'));
	assert.equal((await tool('template_guide', { topic: 'overview' })).text, await readFile(new URL('SKILL.md', root), 'utf8'));
	assert.equal((await tool('template_guide', { topic: 'nope' })).isError, true);
});

test('tool arguments: unknown and missing input is refused by name', async () => {
	for (const [name, args, word] of [
		['validate_template', { ...draft('x'), pdf_password_field: 'number' }, 'pdf_password_field'],
		['preview_template', { ...draft('x'), pdf_watermark: 'x' }, 'pdf_watermark'],
		['list_templates', { extra: 1 }, 'extra'],
		['validate_template', { collection: 'orders' }, 'body'],
		['validate_template', draft('x'.repeat(200_001)), 'body'],
	]) {
		const answer = await tool(name, args);

		assert.equal(answer.isError, true, name);
		assert.ok(answer.text.includes(word), answer.text);
		assert.equal(answer.engine.calls.length, 0);
	}
});

test('S7: validate_template answers OK without calling the engine or writing', async () => {
	const answer = await tool('validate_template', draft('<p>{{ $number }} {{label $status}}</p>', { css: 'p { color: red; }' }));

	assert.equal(answer.isError, false, answer.text);
	assert.match(answer.text, /^OK/);
	assert.match(answer.text, /record 1/);
	assert.equal(answer.engine.calls.length, 0);
	assert.deepEqual(answer.host.writes, []);
});

test('S7: validate_template reports code, message and position, body and CSS both', async () => {
	const syntax = await tool('validate_template', draft('<p>\n{{#if $number}}</p>', { css: 'p { background: url(https://evil.example/x.png); }' }));

	assert.match(syntax.text, /PDF_STUDIO_TEMPLATE_INVALID/);
	assert.match(syntax.text, /line 2/);
	assert.match(syntax.text, /PDF_STUDIO_REMOTE_RESOURCE/);

	const missing = await tool('validate_template', draft('<p>\n{{ $margin }}</p>'));
	const typo = await tool('validate_template', draft('<p>\n{{ $typo }}</p>'));

	assert.match(missing.text, /PDF_STUDIO_FIELD_UNAVAILABLE.*line 2/s);
	// A hidden field and one that does not exist answer alike.
	assert.equal(missing.text.replace('$margin', '$typo'), typo.text);
	assert.match((await tool('validate_template', draft('{{ $customer.iban }}'))).text, /PDF_STUDIO_FIELD_UNAVAILABLE/);
	assert.match((await tool('validate_template', draft('x', { theme: 99 }))).text, /PDF_STUDIO_THEME_UNAVAILABLE/);
});

test('S7: a problem states the position of its marker once', async () => {
	for (const body of ['<p>\n{{ $typo }}</p>', '<p>\n{{#if $number}}</p>']) {
		const { text } = await tool('validate_template', draft(body));

		assert.equal(text.match(/line 2/g).length, 1, text);
		assert.match(text, / \(at "\{\{/);
	}
});

test('S7: a problem quotes the marker of the draft it is about, bounded, and the forms of a total', async () => {
	const { text } = await tool('validate_template', draft('<p>\n{{count $lines where(qty > 1)}}</p>'));

	assert.match(text, /line 2, column 1\) \(at "\{\{count \$lines where\(qty > 1\)\}\}"/);
	assert.ok(text.includes('{{count($list where(…))}}') && text.includes('cannot go through a second list'), text);

	const long = await tool('validate_template', draft(`{{ <b>\n${'x'.repeat(500)} }}`));

	assert.match(long.text, /at "\{\{ <b>\\nx+…"/);
	assert.ok(long.text.length < 400, long.text);
	assert.doesNotMatch(long.text, /Totals:/);
});

test('S7: a draft cannot reach remote resources, local files or other people\'s files', async () => {
	for (const [body, code] of [
		['<img src="https://evil.example/x.png">', /PDF_STUDIO_REMOTE_RESOURCE/],
		['<img src="file:///etc/passwd">', /PDF_STUDIO_REMOTE_RESOURCE/],
		[`{{image "${THEIR_FILE}"}}`, /PDF_STUDIO_ASSET_INVALID/],
	]) {
		for (const name of ['validate_template', 'preview_template']) {
			const answer = await tool(name, draft(body));

			assert.equal(answer.isError, true, `${name} ${body}`);
			assert.match(answer.text, code);
			assert.equal(answer.engine.calls.length, 0);
		}
	}
});

test('S4: a requester with no readable record learns nothing from a draft', async () => {
	const answer = await tool('preview_template', { collection: 'vaults', body: '{{ $combination }}', theme: 3 });

	assert.equal(answer.isError, true);
	assert.match(answer.text, /no record/i);
	assert.equal(answer.engine.calls.length, 0);
});

test('S8: preview_template returns a page of the real PDF as a PNG and the page count', async () => {
	const answer = await tool('preview_template', draft('<p>{{ $number }}</p><script>alert(1)</script>'), { host: fakeHost({ settings: { optimize: true } }) });

	assert.equal(answer.isError, false, answer.text);
	assert.equal(answer.image.mimeType, 'image/png');
	assert.match(answer.text, /page 1 of 2/i);
	assert.match(answer.text, /record 1 \(the first you can read\)/i);

	const first = png(answer.image);

	assert.deepEqual([first.width, first.height], [892, 1263]);
	assert.equal(first.at(0.01), 'ffffff');
	// The bar one third up from the bottom of page 1.
	assert.equal(first.at(1 - 1 / 3 - 0.02), '000000');

	const [convert, ...more] = answer.engine.calls;

	assert.equal(more.length, 0);
	assert.match(convert.url, /convert\/html$/);
	assert.equal(convert.form.get('stages').includes('optimize'), false);

	const html = await convert.form.getAll('files').find((file) => file.name === 'index.html').text();

	assert.ok(html.includes('<p>A-1</p>'));
	assert.ok(!html.includes('alert(1)'));
	assert.deepEqual(answer.host.writes, []);

	const second = png((await tool('preview_template', draft('x', { page: 2, id: 1 }))).image);

	assert.equal(second.at(1 - 2 / 3 - 0.02), '000000');
	assert.equal(second.at(1 - 1 / 3 - 0.02), 'ffffff');
});

test('S8: a page past the end answers the page count', async () => {
	const answer = await tool('preview_template', draft('x', { page: 3 }));

	assert.equal(answer.isError, true);
	assert.match(answer.text, /PDF_STUDIO_REQUEST_INVALID.*2 page/);
	assert.equal(answer.image, undefined);
});

test('S8: the image is bounded whatever the page size', async () => {
	for (const size of [[14400, 14400], [14400, 3], [3, 14400], [200000, 200000], [1, 1]]) {
		const answer = await tool('preview_template', draft('x'), { engine: fakeEngine({ bytes: pdf([size]) }) });

		assert.equal(answer.isError, false, `${size} ${answer.text}`);

		const { width, height } = png(answer.image);

		assert.ok(width >= 1 && height >= 1 && width <= 1568 && height <= 1568 && width * height <= 1_200_000, `${size}: ${width}x${height}`);
	}
});

test('S8: a corrupt or encrypted PDF answers a stable error', async () => {
	for (const bytes of [new TextEncoder().encode('%PDF-1.7\nnot a document'), pdf([[595, 842]], { encrypted: true })]) {
		const answer = await tool('preview_template', draft('x'), { engine: fakeEngine({ bytes }) });

		assert.equal(answer.isError, true);
		assert.match(answer.text, /PDF_STUDIO_ENGINE_FAILED/);
		assert.equal(answer.image, undefined);
	}
});

test('S8: without a theme the first readable one is used and named', async () => {
	const answer = await tool('preview_template', { collection: 'orders', body: 'x' });

	assert.equal(answer.isError, false, answer.text);
	assert.match(answer.text, /theme 3 \(Professional\)/);
});

test('S8: previews share the conversion slots and stop when the client disconnects', async () => {
	const engine = fakeEngine({ delay: 20 });

	await Promise.all(Array.from({ length: 10 }, () => tool('preview_template', draft('x'), { engine })));
	assert.equal(engine.peak, 6);

	const slow = fakeEngine({ delay: 50 });

	await tool('preview_template', draft('x'), { engine: slow, onSend: (listeners) => setTimeout(() => listeners.close(), 25) });
	assert.equal(slow.calls[0].signal.aborted, true);
	assert.equal(slow.calls.length, 1);
});

test('S5: money fields never suggest a currency; an obvious currency field is offered', async () => {
	const plain = await tool('describe_collection', { collection: 'orders' });

	assert.doesNotMatch(plain.text, /USD|\$currency/);
	assert.match(plain.text, /money.*only.*currency/i);

	FIELDS.orders.currency = 'string';
	ALLOWED.orders.push('currency');
	SCHEMA.collections.orders.fields.currency = { type: 'string', special: [] };

	try {
		const { text } = await tool('describe_collection', { collection: 'orders' });

		assert.ok(text.includes('{{money $total $currency}}'), text);
		assert.doesNotMatch(text, /\{\{number \$total/);
	} finally {
		delete FIELDS.orders.currency;
		delete SCHEMA.collections.orders.fields.currency;
		ALLOWED.orders.pop();
	}
});

test('S5: a long answer keeps its notes and names every relation it cut', async (t) => {
	const { customers } = SCHEMA.collections;
	const before = [FIELDS.customers, customers.fields];

	t.after(() => { [FIELDS.customers, customers.fields] = before; });
	FIELDS.customers = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [`${'long_name_'.repeat(20)}${index}`, 'string']));
	customers.fields = Object.fromEntries(Object.keys(FIELDS.customers).map((name) => [name, { type: 'string', special: [] }]));

	const { text } = await tool('describe_collection', { collection: 'orders' }, { accountability: ADMIN });

	assert.match(text, /Language codes: en-US, es-MX/);
	assert.match(text, /\(cut: customer → customers \(to one\)/);
	assert.match(text, /## lines → order_lines/, 'what still fits is kept');
});

test('S7: validate_template refuses a collection that is absent or unreadable, alike', async () => {
	const unreadable = await tool('validate_template', { collection: 'vaults', body: 'x', theme: 3 });
	const absent = await tool('validate_template', { collection: 'nothing', body: 'x', theme: 3 });

	assert.equal(unreadable.isError, true);
	assert.match(unreadable.text, /PDF_STUDIO_REQUEST_INVALID/);
	assert.equal(unreadable.text, absent.text);

	const empty = await tool('validate_template', draft('x'), { host: fakeHost({ records: [] }) });

	assert.equal(empty.isError, false, empty.text);
	assert.match(empty.text, /NOT checked/);
});

test('S8: the instructions and the preview say how to choose a record', async () => {
	for (const file of ['server.ts', 'tools/draft-tools.ts']) {
		assert.match(await readFile(new URL(`../../src/endpoint/mcp/${file}`, import.meta.url), 'utf8'), /Directus MCP server\\?'s items tool/, file);
	}
});
