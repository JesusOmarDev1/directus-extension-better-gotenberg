/**
 * Test doubles shared by the generation tests.
 *
 * Everything here is in memory: the pipeline receives its data source and its HTTP
 * client as ports, so no test opens a socket or a database connection.
 */

export const encoder = new TextEncoder();
export const decoder = new TextDecoder();

/** A byte sequence that passes the engine's PDF magic check. */
export function pdfBytes(label = 'out') {
	return encoder.encode(`%PDF-1.7\n${label}\n`);
}

/** A settings row with only the URL required. */
export function settings(overrides = {}) {
	return {
		gotenberg_url: 'http://gotenberg:3000',
		filename_prefix: 'acme-',
		batch_size: null,
		timeout_seconds: null,
		...overrides,
	};
}

/**
 * A `DataPort` that records every call and answers from the given configuration.
 * Rows come back in the order the pipeline asked for them, as the real adapter does.
 */
export function fakeDataPort(config = {}) {
	const calls = { settings: 0, templatesById: [], templatesForCollection: [], themesById: [], records: [] };

	return {
		calls,
		async readSettings() {
			calls.settings += 1;

			return config.settings === undefined ? settings() : config.settings;
		},
		async readTemplateById(id) {
			calls.templatesById.push(String(id));

			return (config.templatesById ?? {})[String(id)] ?? null;
		},
		async readTemplatesForCollection(collection) {
			calls.templatesForCollection.push(collection);

			return config.templatesForCollection ?? [];
		},
		async readThemeById(id) {
			calls.themesById.push(String(id));

			return (config.themesById ?? {})[String(id)] ?? null;
		},
		async readRecords(collection, ids) {
			calls.records.push({ collection, ids: [...ids] });

			const rows = typeof config.records === 'function' ? await config.records(collection, ids) : (config.records ?? []);
			const byId = new Map(rows.map((row) => [String(row.id), row]));

			// One entry per id, in selection order, `null` where the record is not readable.
			return ids.map((id) => byId.get(String(id)) ?? null);
		},
	};
}

/**
 * An `HttpPort` that turns every request it receives into an inspectable record:
 * the URL, one part per multipart entry and the abort signal the caller created.
 */
export function fakeHttp(respond = () => undefined) {
	const calls = [];

	const http = async ({ url, form, signal }) => {
		const parts = [];

		for (const [name, value] of form.entries()) {
			parts.push({
				name,
				filename: typeof value === 'string' ? '' : value.name,
				type: typeof value === 'string' ? 'text/plain' : value.type,
				bytes: typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(await value.arrayBuffer()),
			});
		}

		const call = { url, parts, signal };

		calls.push(call);

		const answer = respond(call);

		if (answer instanceof Error) throw answer;

		return { status: 200, ok: true, traceId: null, bytes: pdfBytes('out'), message: '', ...answer };
	};

	return { calls, http };
}

/** The multipart filenames of one recorded request, in the order they were sent. */
export function filenames(partList) {
	return partList.map((part) => part.filename);
}

/** Text content of one recorded multipart part. */
export function partText(part) {
	return decoder.decode(part.bytes);
}

/**
 * An `FsPort` over an in-memory tree (S13).
 *
 * `tree` maps a directory path to its entries (`{ name, directory }`) and `files` maps a
 * file path to its bytes. A path the tree does not hold rejects like the real port does,
 * which is how the tests exercise a missing `fonts/` directory.
 */
export function fakeFontFs(tree = {}, files = {}) {
	const calls = { list: [], read: [] };

	return {
		calls,
		async list(path) {
			calls.list.push(path);

			const entries = tree[path];

			if (entries === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });

			return entries;
		},
		async read(path) {
			calls.read.push(path);

			const bytes = files[path];

			if (bytes === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });

			return bytes;
		},
	};
}

/**
 * The `fonts/` tree as the pipeline sees it: `{ inter: ['inter-variable.ttf'] }` plus the
 * `rootEntries` the real directory also holds (this README and `.gitkeep` by default).
 */
export function fakeFontTree(spec = {}, { rootEntries, missingRoot = false } = {}) {
	const tree = {};
	const files = {};
	const kept = rootEntries ?? [
		{ name: 'README.md', directory: false },
		{ name: '.gitkeep', directory: false },
	];

	if (!missingRoot) tree.fonts = [...kept, ...Object.keys(spec).map((family) => ({ name: family, directory: true }))];

	for (const [family, entries] of Object.entries(spec)) {
		tree[`fonts/${family}`] = entries.map((entry) =>
			typeof entry === 'string' ? { name: entry, directory: false } : entry,
		);

		for (const entry of entries) {
			if (typeof entry !== 'string') continue;

			files[`fonts/${family}/${entry}`] = encoder.encode(`bytes:${family}/${entry}`);
		}
	}

	return fakeFontFs(tree, files);
}

/** A pipeline `fonts` dependency with no delivered family, for tests that do not exercise fonts. */
export function emptyFonts() {
	return { fs: fakeFontTree({}) };
}
