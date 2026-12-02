import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('package manifest declares the supported Directus bundle contract', () => {
	assert.equal(manifest.name, 'directus-extension-better-gotenberg');
	assert.equal(manifest.devDependencies['@directus/extensions-sdk'], '18.0.2');
	assert.equal(manifest['directus:extension'].type, 'bundle');
	assert.equal(manifest['directus:extension'].host, '>=12.2.0 <13.0.0');
	assert.deepEqual(manifest['directus:extension'].entries.map(({ type }) => type).sort(), ['endpoint', 'hook', 'module']);
	assert.equal(manifest.scripts.build, 'directus-extension build');
	assert.equal(manifest.scripts['syntax-test'], 'node --test test/');
	// Pins `directus-extension validate`: no license/readme errors, no legal choice for the maintainer.
	assert.equal(manifest.private, true);
	assert.equal(manifest.license, 'UNLICENSED');
});

test('bundle build emits the package entry artifacts', () => {
	assert.ok(existsSync(new URL('../dist/app.js', import.meta.url)), 'dist/app.js must be built');
	assert.ok(existsSync(new URL('../dist/api.js', import.meta.url)), 'dist/api.js must be built');
	assert.ok(existsSync(new URL('../README.md', import.meta.url)), 'README.md must exist for directus-extension validate');
});
