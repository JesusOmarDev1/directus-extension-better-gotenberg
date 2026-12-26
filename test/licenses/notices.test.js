import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { noticesPlugin } from '../../src/licenses/notices.ts';

async function withPackage(files, run) {
	const directory = await mkdtemp(join(tmpdir(), 'pdf-studio-notices-'));
	const root = join(directory, 'node_modules', 'left');

	try {
		await mkdir(root, { recursive: true });
		await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'left', version: '1.0.0', license: 'MIT' }));

		for (const [name, text] of Object.entries(files)) await writeFile(join(root, name), text);

		await run(directory, join(root, 'index.js'));
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

const chunk = (...moduleIds) => ({ 'api.js': { type: 'chunk', moduleIds } });

test('the notices carry licence and NOTICE texts, and both builds share one file', async () => {
	await withPackage({ LICENSE: 'Left licence', NOTICE: 'Left notice', 'index.js': '' }, async (directory, id) => {
		const plugin = noticesPlugin();

		plugin.writeBundle({ dir: directory }, chunk(`\0${id}?commonjs-module`));
		plugin.writeBundle({ dir: directory }, chunk(join(directory, 'src', 'interface', 'pdf-worker-source.js')));

		const notices = await readFile(join(directory, 'THIRD-PARTY-NOTICES.md'), 'utf8');

		for (const text of ['## left@1.0.0', 'Left licence', 'Left notice', '## pdfjs-dist@', '## core-js@', 'Denis Pushkarev']) {
			assert.ok(notices.includes(text), text);
		}
	});
});

test('a bundled package without a licence text fails the build, also when inlined by another', async () => {
	await withPackage({ 'index.js': '' }, async (directory, id) => {
		assert.throws(() => noticesPlugin().writeBundle({ dir: directory }, chunk(id)), /left@1\.0\.0/);
	});
	await withPackage({ LICENSE: 'x', 'index.js': '//#region ../node_modules/.pnpm/inner@2.0.0/node_modules/inner/index.js\n' }, async (directory, id) => {
		assert.throws(() => noticesPlugin().writeBundle({ dir: directory }, chunk(id)), /inner@2\.0\.0/);
	});
});
