import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { mountEndpoint } from '../../src/endpoint/index.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';

const USER = { user: 'u1', role: 'editor', admin: false };
const ORIGIN = 'https://cms.example.com';

/** A host that records every read with the accountability it was made with. */
function fakeHost({ enabled = true, forbidden = [], failing = [], archived = false } = {}) {
	const reads = [];
	const rows = {
		pdf_settings: [{ gotenberg_url: 'http://gotenberg:3000', mcp_enabled: enabled }],
		pdf_templates: [
			{ id: 7, name: 'Invoice', pdf_language: 'es-MX', theme: 3, html: '<p>secret</p>' },
			{ id: 8, name: 'Draft', pdf_language: null, theme: null },
			...(archived ? [{ id: 9, name: 'Old', pdf_language: null, theme: null, archived: true }] : []),
		],
		pdf_themes: [
			{ id: 3, name: 'Professional', css: 'body{}' },
			...(archived ? [{ id: 4, name: 'Legacy', css: '', archived: true }] : []),
		],
		directus_collections: [
			{ collection: 'invoices', pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } },
			{ collection: 'notes', pdf_studio_template_ref: null },
		],
	};

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
		}

		async readByQuery() {
			reads.push([this.collection, this.options.accountability]);

			if (forbidden.includes(this.collection)) throw Object.assign(new Error('forbidden'), { code: 'FORBIDDEN' });
			if (failing.includes(this.collection)) throw new Error('connect postgres://user:hunter2@db');

			return rows[this.collection] ?? [];
		}
	}

	return {
		reads,
		services: { ItemsService },
		database: {},
		getSchema: async () => ({ collections: {}, relations: [] }),
		env: { PUBLIC_URL: `${ORIGIN}/` },
		logger: { error: () => {} },
	};
}

function mount(host) {
	const routes = new Map();

	mountEndpoint({ all: (path, handler) => routes.set(path, handler), get() {} }, host, { fonts: null });

	return routes.get('/mcp');
}

async function send(host, { method = 'POST', headers = {}, body, accountability = USER } = {}) {
	const response = {
		status(code) {
			response.statusCode = code;

			return response;
		},
		headers: {},
		setHeader(name, value) {
			response.headers[name.toLowerCase()] = value;
		},
		end(data) {
			response.text = data === undefined ? '' : String(data);
		},
	};

	await mount(host)({
		method,
		headers: {
			authorization: 'Bearer token',
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			...headers,
		},
		body,
		accountability,
	}, response);

	return { status: response.statusCode, headers: response.headers, text: response.text, json: response.text ? JSON.parse(response.text) : null };
}

const rpc = (method, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params });
const call = rpc('tools/call', { name: 'list_templates', arguments: {} });
const initialize = (protocolVersion) => rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 't', version: '1' } });
const modern = (method, params = {}) => ({
	headers: { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }) },
	body: rpc(method, {
		...params,
		_meta: {
			'io.modelcontextprotocol/protocolVersion': '2026-07-28',
			'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
			'io.modelcontextprotocol/clientCapabilities': {},
		},
	}),
});
const code = (answer) => answer.json.errors[0].extensions.code;

test.beforeEach(() => markReady());
test.after(() => resetReadiness());

test('S1: GET and DELETE answer 405 with Allow: POST and read nothing', async () => {
	for (const method of ['GET', 'DELETE', 'PUT']) {
		const host = fakeHost();
		const answer = await send(host, { method });

		assert.equal(answer.status, 405, method);
		assert.equal(answer.headers.allow, 'POST');
		assert.equal(answer.json.error.message, 'Method not allowed.');
		assert.deepEqual(host.reads, []);
	}
});

test('S1: a 2025 client initializes, lists and calls with plain JSON answers and no session', async () => {
	for (const version of ['2025-03-26', '2025-06-18', '2025-11-25']) {
		const answer = await send(fakeHost(), { body: initialize(version) });

		assert.equal(answer.status, 200, version);
		assert.match(answer.headers['content-type'], /^application\/json/);
		assert.equal(answer.headers['mcp-session-id'], undefined);
		assert.equal(answer.json.result.protocolVersion, version);
		assert.equal(answer.json.result.serverInfo.name, 'pdf-studio');
		assert.equal(answer.json.result.serverInfo.version, JSON.parse(await readFile(new URL('../../package.json', import.meta.url))).version);
		assert.match(answer.json.result.instructions, /never saves/);
		assert.match(answer.json.result.instructions, /Directus MCP/);
		assert.notEqual(answer.json.result.capabilities.tools.listChanged, true);
	}

	const notified = await send(fakeHost(), { body: { jsonrpc: '2.0', method: 'notifications/initialized' } });

	assert.equal(notified.status, 202);
	assert.equal(notified.text, '');

	const listed = await send(fakeHost(), { body: rpc('tools/list') });

	assert.deepEqual(listed.json.result.tools.map((tool) => [tool.name, tool.annotations.readOnlyHint]), [
		['template_guide', true],
		['describe_collection', true],
		['list_templates', true],
		['validate_template', true],
		['preview_template', true],
	]);
});

test('S1: a 2026-07-28 client discovers, lists and calls with plain JSON answers', async () => {
	const discovered = await send(fakeHost(), modern('server/discover'));

	assert.equal(discovered.status, 200, discovered.text);
	assert.match(discovered.json.result.instructions, /never saves/);

	const called = await send(fakeHost(), modern('tools/call', { name: 'list_templates', arguments: {} }));

	assert.equal(called.status, 200, called.text);
	assert.match(called.headers['content-type'], /^application\/json/);
	assert.equal(JSON.parse(called.json.result.content[0].text).templates.length, 2);
});

test('S1: no stream is opened for subscriptions/listen', async () => {
	const answer = await send(fakeHost(), modern('subscriptions/listen', { notifications: {} }));

	assert.match(answer.headers['content-type'], /^application\/json/);
	assert.equal(answer.json.error.code, -32601);
});

test('S1: JSON that is not JSON-RPC answers one JSON-RPC error', async () => {
	for (const body of [{ hello: 'world' }, [], 'text']) {
		const host = fakeHost();
		const answer = await send(host, { body });

		assert.equal(answer.status, 400, JSON.stringify(body));
		assert.ok([-32700, -32600].includes(answer.json.error.code), answer.text);
		assert.deepEqual(host.reads.map(([collection]) => collection), ['pdf_settings']);
	}
});

test('S1: a body that is not declared as JSON is refused', async () => {
	const answer = await send(fakeHost(), { headers: { 'content-type': 'text/plain' }, body: call });

	assert.equal(answer.status, 400);
	assert.equal(code(answer), 'PDF_STUDIO_REQUEST_INVALID');
});

test('S3: while the switch is off only the settings are read and the call is refused', async () => {
	for (const enabled of [false, null, undefined]) {
		const host = fakeHost({ enabled: enabled ?? null });
		const answer = await send(host, { body: call });

		assert.equal(answer.status, 403);
		assert.equal(code(answer), 'PDF_STUDIO_MCP_OFF');
		assert.deepEqual(host.reads, [['pdf_settings', null]]);
	}

	const spanish = await send(fakeHost({ enabled: false }), { headers: { 'directus-locale': 'es-MX' }, body: call });

	assert.match(spanish.json.errors[0].message, /apagado/);
});

test('S3: a closed readiness gate refuses before any read', async () => {
	markFailed('pdf_templates.html has another type.');

	const host = fakeHost();
	const answer = await send(host, { body: call });

	assert.equal(answer.status, 503);
	assert.equal(code(answer), 'PDF_STUDIO_NOT_READY');
	assert.doesNotMatch(answer.text, /pdf_templates/);
	assert.deepEqual(host.reads, []);
});

test('S4: a request with no user, the public role included, is refused before any read', async () => {
	for (const accountability of [null, undefined, { user: null, role: null, admin: false }]) {
		const host = fakeHost();
		const answer = await send(host, { body: call, accountability: accountability ?? null });

		assert.equal(answer.status, 401);
		assert.equal(code(answer), 'PDF_STUDIO_UNIDENTIFIED_REQUEST');
		assert.deepEqual(host.reads, []);
	}
});

test('S4: a user identified by anything but a bearer header is refused (session cookie CSRF)', async () => {
	for (const authorization of [undefined, 'Basic abc', 'Bearer ']) {
		const host = fakeHost();
		const answer = await send(host, { headers: { authorization, cookie: 'directus_session_token=x' }, body: call });

		assert.equal(answer.status, 403);
		assert.equal(code(answer), 'PDF_STUDIO_MCP_REFUSED');
		assert.deepEqual(host.reads, []);
	}
});

test('S1: a foreign Origin is refused and the public URL origin is accepted', async () => {
	for (const origin of ['https://evil.example', 'null', 'http://cms.example.com']) {
		const host = fakeHost();
		const answer = await send(host, { headers: { origin }, body: call });

		assert.equal(answer.status, 403, origin);
		assert.equal(code(answer), 'PDF_STUDIO_MCP_REFUSED');
		assert.deepEqual(host.reads, []);
	}

	assert.equal((await send(fakeHost(), { headers: { origin: ORIGIN }, body: call })).status, 200);
});

test('S9: list_templates answers what the requester reads, with their accountability', async () => {
	const host = fakeHost();
	const answer = await send(host, { body: call });

	assert.notEqual(answer.json.result.isError, true);
	assert.deepEqual(JSON.parse(answer.json.result.content[0].text), {
		templates: [
			{ id: 7, name: 'Invoice', language: 'es-MX', theme: { id: 3, name: 'Professional' }, collections: ['invoices'] },
			{ id: 8, name: 'Draft', language: null, theme: null, collections: [] },
		],
		themes: [{ id: 3, name: 'Professional' }],
	});

	const [settings, ...others] = host.reads;

	assert.deepEqual(settings, ['pdf_settings', null]);
	assert.deepEqual(others.map(([collection]) => collection).sort(), ['directus_collections', 'pdf_templates', 'pdf_themes']);
	assert.ok(others.every(([, accountability]) => accountability === USER));
});

test('S9: unreadable templates or themes are absent, and collections are omitted when unreadable', async () => {
	const limited = await send(fakeHost({ forbidden: ['pdf_themes', 'directus_collections'] }), { body: call });
	const list = JSON.parse(limited.json.result.content[0].text);

	assert.deepEqual(list.themes, []);
	assert.deepEqual(list.templates[0], { id: 7, name: 'Invoice', language: 'es-MX', theme: { id: 3, name: null } });

	const none = await send(fakeHost({ forbidden: ['pdf_templates', 'pdf_themes', 'directus_collections'] }), { body: call });

	assert.deepEqual(JSON.parse(none.json.result.content[0].text), { templates: [], themes: [] });
});

test('T6 S10: list_templates omits archived templates and themes', async () => {
	const host = fakeHost({ archived: true });
	const answer = await send(host, { body: call });
	const list = JSON.parse(answer.json.result.content[0].text);

	assert.notEqual(answer.json.result.isError, true);
	assert.deepEqual(list.templates.map((entry) => entry.id), [7, 8], 'the archived template is not listed');
	assert.deepEqual(list.themes.map((entry) => entry.id), [3], 'the archived theme is not listed');
});

test('S4: an unexpected failure is a tool error with a code and no detail', async () => {
	const answer = await send(fakeHost({ failing: ['pdf_templates'] }), { body: call });

	assert.equal(answer.status, 200);
	assert.equal(answer.json.result.isError, true);
	assert.match(answer.json.result.content[0].text, /^PDF_STUDIO_INTERNAL_ERROR: /);
	assert.doesNotMatch(answer.text, /hunter2|postgres|\bat /);
});

test('S17: one POST holds at most 10 messages, refused before any tool runs', async () => {
	const batch = (count) => Array.from({ length: count }, (_, index) => ({ ...call, id: index + 1 }));
	const refused = fakeHost();
	const answer = await send(refused, { body: batch(11) });

	assert.equal(answer.status, 400, answer.text);
	assert.deepEqual(answer.json, {
		jsonrpc: '2.0',
		id: null,
		error: { code: -32600, message: 'Invalid Request: Batch must not exceed 10 messages' },
	});
	assert.deepEqual(refused.reads.map(([collection]) => collection), ['pdf_settings']);

	const allowed = await send(fakeHost(), { body: batch(10) });

	assert.equal(allowed.status, 200, allowed.text);
	assert.equal(allowed.json.length, 10);
});
