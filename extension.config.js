import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
// css-tree's ESM entry (lib/index.js) reads its data files through createRequire, which
// Rollup cannot bundle: it leaves relative requires like ../data/patch.json in dist/api.js.
// Its dist ESM build inlines the same data, so the API bundle resolves the package there.
const cssTreeBundle = require.resolve('css-tree/dist/csstree.esm');

export default {
	plugins: [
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
