import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));
/** One empty page; PDFium rebuilds the missing cross-reference table. */
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
const cli = join(root, 'node_modules', '@directus', 'extensions-sdk', 'cli.js');

test('S8: the built API bundle loads without unresolved relative requires', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'pdf-studio-bundle-'));

	try {
		const output = join(directory, 'api.js');
		await execFileAsync(process.execPath, [
			cli,
			'build',
			'-t', 'endpoint',
			'-i', join(root, 'src', 'endpoint', 'index.ts'),
			'-o', output,
		], { cwd: root });

		const bundle = await readFile(output, 'utf8');

		assert.doesNotMatch(bundle, /\.\.\/data\/patch\.json/, 'css-tree data patch is bundled, not required at runtime');
		assert.doesNotMatch(bundle, /mdn-data\/css\//, 'css-tree mdn data is bundled, not required at runtime');
		assert.doesNotMatch(bundle, /\bcreateRequire\b/, 'the bundle never resolves data through createRequire');
		assert.doesNotMatch(bundle, /(?:from\s*|require\()["']bignumber\.js["']/, 'bignumber.js is bundled, not required at runtime');

		const loaded = await import(pathToFileURL(output).href);
		assert.equal(loaded.default?.id, 'pdf-studio', 'the endpoint entry registers without a module load error');
		assert.equal(typeof loaded.default?.handler, 'function', 'the endpoint keeps its handler');

		// A preview draws in a worker thread that runs the built chunk itself, with the wasm beside it.
		const chunks = join(directory, 'api-chunks');
		const chunk = (await readdir(chunks)).find((name) => name.startsWith('raster-'));
		const { rasterizePage } = await import(pathToFileURL(join(chunks, chunk)).href);
		const drawn = await rasterizePage(new TextEncoder().encode(PDF), 1);

		assert.equal(drawn.pages, 1);
		assert.equal(drawn.png.subarray(1, 4).toString(), 'PNG');

		const notices = await readFile(join(directory, 'THIRD-PARTY-NOTICES.md'), 'utf8');

		for (const name of [
			'@hyzyla/pdfium', '@modelcontextprotocol/server', '@opentelemetry/api', 'zod', 'valibot', 'parse5', 'entities',
			'css-tree', 'mdn-data', 'source-map-js', 'bignumber.js', 'ajv', 'ajv-formats', 'fast-uri', 'content-type',
		]) assert.match(notices, new RegExp(`^## ${name}@\\d`, 'm'), name);

		// PDFium's own notices are part of the file, with the licence they point to.
		assert.ok(notices.includes('The FreeType Project LICENSE'));
		assert.doesNotMatch(notices, /\(LICENSE\.md\)/);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

const read = (relative) => readFile(new URL(`../../${relative}`, import.meta.url), 'utf8');

test('S1: the unused css-what and postcss-svgo overrides are absent from package.json and package-lock.json', async () => {
	const manifest = JSON.parse(await read('package.json'));
	const lock = JSON.parse(await read('package-lock.json'));
	const overrides = manifest.overrides ?? {};
	const removed = ['css-what', 'postcss-svgo'];

	for (const name of removed) {
		assert.equal(Object.hasOwn(overrides, name), false, `${name} is not an override in package.json`);
		assert.equal(lock.packages[''].overrides?.[name], undefined, `${name} is not recorded in the lockfile root overrides`);
		assert.equal(
			Object.hasOwn(lock.packages, `node_modules/${name}`),
			false,
			`${name} is not part of the resolved dependency graph`,
		);
	}

	assert.deepEqual(Object.keys(overrides).sort(), ['cssnano', 'semver', 'vite'], 'the remaining overrides are unchanged');

	const lockSource = await read('package-lock.json');

	assert.equal(lockSource.includes('css-what'), false);
	assert.equal(lockSource.includes('postcss-svgo'), false);
});

test('S1: the E2E port documentation matches e2e/support.js and the Compose default', async () => {
	const support = await read('e2e/support.js');
	const compose = await read('docker-compose.yml');
	const readme = await read('README.md');
	const contributing = await read('CONTRIBUTING.md');
	const fallback = /PDF_STUDIO_E2E_URL \?\? '([^']+)'/.exec(support)?.[1];
	const composePort = /\$\{DIRECTUS_PORT:-(\d+)\}:8055/.exec(compose)?.[1];

	assert.equal(fallback, 'http://127.0.0.1:8066', 'e2e/support.js keeps the documented fallback URL');
	assert.equal(composePort, '8055', 'docker-compose.yml keeps the default Compose host port');

	for (const [label, document] of [['README.md', readme], ['CONTRIBUTING.md', contributing]]) {
		assert.ok(document.includes(fallback), `${label} documents the E2E fallback URL`);
		assert.ok(document.includes(`http://127.0.0.1:${composePort}`), `${label} documents the default Compose port override`);
	}
});

test('Gotenberg is pinned to one exact release in Compose and in the documents that state it', async () => {
	const compose = await read('docker-compose.yml');
	const version = /gotenberg\/gotenberg:\$\{GOTENBERG_VERSION:-(\d+\.\d+\.\d+)\}/.exec(compose)?.[1];

	assert.ok(version, 'the Compose default is an exact x.y.z tag');
	assert.ok((await read('.tools-versions.toml')).includes(`gotenberg = "${version}"`), '.tools-versions.toml states the pin');

	for (const path of ['README.md', 'RISKS.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/installation.md', '.agents/rules/code.md']) {
		assert.ok((await read(path)).includes(version), `${path} states ${version}`);
	}
});

test('S1: tsconfig keeps the TypeScript include scope and the docs describe it accurately', async () => {
	const tsconfig = JSON.parse(await read('tsconfig.json'));
	const contributing = await read('CONTRIBUTING.md');
	const verification = await read('.agents/rules/verification.md');

	assert.deepEqual(tsconfig.include, ['src/**/*.ts', 'test/**/*.ts'], 'tsc covers TypeScript sources and TypeScript tests only');
	assert.match(
		contributing,
		/Strict checking of TypeScript modules; no emit\. This does not type-check Vue SFCs or JavaScript tests\./,
	);
	assert.match(verification, /does not type-check `\.vue` files or JavaScript tests/, 'the rules keep the same scope wording');
});
