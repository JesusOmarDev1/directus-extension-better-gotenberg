/** The engine's five lossless optimizer passes, as `pdf_settings.optimize_passes` names them. */
export const OPTIMIZE_PASSES = ['object_streams', 'dedup', 'recompress_images', 'compress_streams', 'subset_fonts'] as const;

export type OptimizePass = (typeof OPTIMIZE_PASSES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A list of names; an array holding anything else is malformed. */
export function isList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/**
 * The passes a stored value turns on.
 *
 * The column holds the list of active passes. An object is the earlier shape, where only
 * an explicit `false` disables a pass; anything else is unusable and runs every pass, so
 * a malformed value never stops a generation.
 */
export function activePasses(value: unknown): OptimizePass[] {
	if (isList(value)) return OPTIMIZE_PASSES.filter((name) => value.includes(name));

	return OPTIMIZE_PASSES.filter((name) => !isRecord(value) || value[name] !== false);
}

/**
 * The list that replaces an empty or old-shape stored value, or `null` to leave the value
 * as it is: already a list, or holding something a rewrite would lose.
 */
export function migratedPasses(stored: unknown): OptimizePass[] | null {
	let value = stored;

	if (typeof value === 'string') {
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}

	if (value === null || value === undefined) return [...OPTIMIZE_PASSES];
	if (!isRecord(value)) return null;

	const lossless = Object.entries(value).every(
		([name, on]) => (OPTIMIZE_PASSES as readonly string[]).includes(name) && (on === null || typeof on === 'boolean'),
	);

	return lossless ? activePasses(value) : null;
}
