import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import { FONTS_DIRECTORY } from './fonts.ts';
import type { FsEntry, FsPort } from './fonts.ts';
import type { FontsDependencies } from './pipeline.ts';

/**
 * The production half of font delivery (S13): `node:fs` behind the `FsPort` that
 * `./fonts.ts` reads, so the loader itself stays pure and testable.
 *
 * The directory is resolved once per host and then scanned once per request, so a font
 * dropped next to the extension is picked up by the next generation without a restart.
 */

/** Overrides where the operator's font directory is; unset means `<cwd>/fonts`. */
export const FONTS_DIRECTORY_ENV = 'PDF_STUDIO_FONTS_DIR';

/** The `node:fs` port: entries as the directory reports them, file bytes as they are. */
export function nodeFsPort(): FsPort {
	return {
		async list(path: string): Promise<readonly FsEntry[]> {
			const entries = await readdir(path, { withFileTypes: true });

			return entries.map((entry) => ({ name: entry.name, directory: entry.isDirectory() }));
		},
		async read(path: string): Promise<Uint8Array> {
			return new Uint8Array(await readFile(path));
		},
		async stat(path: string): Promise<{ mtimeMs: number; size: number }> {
			return stat(path);
		},
	};
}

/**
 * Where the font directory is on this host.
 *
 * A Directus instance mounts the extension under its own directory and starts the API
 * from the project root, so the working directory is not where the operator's fonts
 * live: `PDF_STUDIO_FONTS_DIR` names it explicitly, and the documented default is
 * `fonts/` next to the process' working directory.
 */
export function fontsDirectory(options: { env?: Record<string, string | undefined>; cwd?: string } = {}): string {
	const env = options.env ?? process.env;
	const configured = (env[FONTS_DIRECTORY_ENV] ?? '').trim();
	const cwd = options.cwd ?? process.cwd();

	return configured === '' ? join(cwd, FONTS_DIRECTORY) : resolve(isAbsolute(configured) ? configured : join(cwd, configured));
}

/** The font dependency the endpoint hands to the pipeline. */
export function createFontsSource(options: { env?: Record<string, string | undefined>; cwd?: string } = {}): FontsDependencies {
	return { fs: nodeFsPort(), root: fontsDirectory(options) };
}
