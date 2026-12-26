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
			// fetch it only when the preview opens. The API build keeps its single file.
			name: 'pdf-studio-lazy-preview-chunk',
			outputOptions(options) {
				if (typeof options.file !== 'string' || path.basename(options.file) !== 'app.js') return options;

				const { file, ...rest } = options;

				return {
					...rest,
					dir: path.dirname(file),
					entryFileNames: 'app.js',
					chunkFileNames: 'chunks/[name].js',
					inlineDynamicImports: false,
				};
			},
		},
	],
};
