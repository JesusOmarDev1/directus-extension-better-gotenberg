import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { readSkill } from './src/endpoint/mcp/skill-read.ts';

const require = createRequire(import.meta.url);
// css-tree's ESM entry (lib/index.js) reads its data files through createRequire, which
// Rollup cannot bundle: it leaves relative requires like ../data/patch.json in dist/api.js.
// Its dist ESM build inlines the same data, so the API bundle resolves the package there.
const cssTreeBundle = require.resolve('css-tree/dist/csstree.esm');

export default {
	plugins: [
		{
			// The published package carries no `skills/` folder: the text template_guide answers
			// is inlined here, into the chunk of the module that reads it when unbuilt.
			name: 'pdf-studio-skill',
			load(id) {
				if (!id.replaceAll('\\', '/').endsWith('/src/endpoint/mcp/skill.ts')) return null;

				const skill = readSkill(new URL('./skills/pdf-studio-templates/', import.meta.url));

				return `export const SKILL = ${JSON.stringify(skill)};`;
			},
		},
		{
			// PDFium's wasm ships as a file beside the preview's chunk: inlined as base64 it would
			// be 7.1 MB of JavaScript to parse instead of 5.3 MB of bytes.
			name: 'pdf-studio-pdfium-wasm',
			load(id) {
				if (!id.replaceAll('\\', '/').endsWith('/src/generate/pdfium-wasm.ts')) return null;

				return "import { readFile } from 'node:fs/promises';\n" +
					"export const readPdfiumWasm = () => readFile(new URL('pdfium.wasm', import.meta.url));";
			},
			generateBundle(options) {
				if (options.entryFileNames !== 'api.js') return;

				const source = readFileSync(require.resolve('@hyzyla/pdfium/pdfium.wasm'));

				this.emitFile({ type: 'asset', fileName: 'api-chunks/pdfium.wasm', source });
				// The wasm is third party code whose licenses travel with the binary.
				const notices = path.join(path.dirname(require.resolve('@hyzyla/pdfium/pdfium.wasm')), '../THIRD_PARTY_NOTICES.md');

				this.emitFile({ type: 'asset', fileName: 'api-chunks/pdfium-notices.md', source: readFileSync(notices) });
			},
		},
		{
			name: 'pdf-studio-css-tree-bundle',
			resolveId(source) {
				return source === 'css-tree' ? cssTreeBundle : null;
			},
		},
		{
			// The SDK pins the app build to one file with `inlineDynamicImports`, which would fold
			// the lazily imported PDF engine back into the Studio entry (S15). Directus 12.2 rolls
			// every app extension into one bundle and serves each emitted chunk from
			// /extensions/sources/<chunk>, so emitting the engine as its own chunk lets the app
			// fetch it only when the preview opens.
			name: 'pdf-studio-lazy-preview-chunk',
			outputOptions(options) {
				const name = typeof options.file === 'string' ? path.basename(options.file) : '';

				// The API build keeps its lazy MCP SDK in a chunk too, so it loads on first use.
				if (name !== 'app.js' && name !== 'api.js') return options;

				const { file, ...rest } = options;

				// Chunk names carry a hash: an earlier build's files would stay and be published.
				if (name === 'api.js') rmSync(path.join(path.dirname(file), 'api-chunks'), { recursive: true, force: true });

				return {
					...rest,
					dir: path.dirname(file),
					entryFileNames: name,
					chunkFileNames: name === 'app.js' ? 'chunks/[name].js' : 'api-chunks/[name]-[hash].js',
					inlineDynamicImports: false,
					// Zod is shared by the entry (through the Directus SDK) and the lazy MCP SDK. In
					// its own chunk, no chunk imports api.js back: the host re-imports api.js alone on
					// an extension reload, so the bundle's own code must stay in that file.
					...(name === 'api.js' && { manualChunks: (id) => (/[\\/]node_modules[\\/]zod[\\/]/.test(id) ? 'zod' : undefined) }),
				};
			},
		},
	],
};
