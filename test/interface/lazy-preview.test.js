import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * S15: a Studio session that never opens the preview must neither download nor evaluate
 * PDF.js or its inlined worker source; the engine loads as a separate lazy chunk.
 *
 * The behavior is pinned at the two levels the host consumes: the component entry has no
 * static edge to the engine, and the bundle the extension build emits keeps the engine
 * (with the worker source) in its own chunk referenced only through a dynamic import.
 */

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));
const cli = join(root, 'node_modules', '@directus', 'extensions-sdk', 'cli.js');

async function componentSource() {
	return readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
}

test('S15: the component imports the PDF engine dynamically inside the preview flow', async () => {
	const component = await componentSource();

	assert.ok(
		!/^\s*import\s+(?!type\b)[^;\n]*from\s+['"]\.\/pdf-renderer\.ts['"]/m.test(component),
		'the engine is not part of the entry module graph',
	);
	assert.ok(
		/import\(\s*['"]\.\/pdf-renderer\.ts['"]\s*\)/.test(component),
		'the preview opens the engine with a dynamic import',
	);
});

test('S15: the built app entry keeps PDF.js and the worker source in a lazy chunk', async () => {
	// The generated worker module is ignored by git and may not exist on a fresh clone.
	await execFileAsync(process.execPath, ['scripts/pdf-worker.mjs'], { cwd: root });

	const directory = await mkdtemp(join(tmpdir(), 'pdf-studio-lazy-'));

	try {
		const output = join(directory, 'app.js');
		await execFileAsync(process.execPath, [
			cli,
			'build',
			'-t', 'interface',
			'-i', join(root, 'src', 'interface', 'index.ts'),
			'-o', output,
		], { cwd: root });

		const entry = await readFile(output, 'utf8');
		const files = await readdir(directory, { recursive: true });
		const chunkFiles = files.filter((file) => file !== 'app.js' && file.endsWith('.js'));

		assert.ok(chunkFiles.length > 0, 'the build emits a lazy chunk beside the entry');
		assert.ok(!/licstart/.test(entry), 'the pdf.js worker source stays out of the entry bundle');
		assert.ok(
			/import\(\s*['"]\.\/chunks\/[^'"]+\.js['"]\s*\)/.test(entry),
			'the entry reaches the engine only through a dynamic import',
		);

		let lazySource = '';
		for (const file of chunkFiles) lazySource += await readFile(join(directory, file), 'utf8');
		assert.ok(/licstart/.test(lazySource), 'the worker source ships inside the lazy chunk');
		assert.ok(/PDFWorker/.test(lazySource), 'the pdf.js library ships inside the lazy chunk');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
