import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));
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

		const loaded = await import(pathToFileURL(output).href);
		assert.equal(loaded.default?.id, 'pdf-studio', 'the endpoint entry registers without a module load error');
		assert.equal(typeof loaded.default?.handler, 'function', 'the endpoint keeps its handler');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
