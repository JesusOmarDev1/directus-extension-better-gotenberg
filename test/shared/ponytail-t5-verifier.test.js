import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
