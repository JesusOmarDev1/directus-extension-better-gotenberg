/**
 * The optimizer's five lossless passes: the name `pdf_settings.optimize_passes` stores and
 * the key the engine stage (and the settings panel) uses, in the order both are written.
 */
export const PASSES = [
	{ column: 'object_streams', field: 'objectStreams' },
	{ column: 'dedup', field: 'dedup' },
	{ column: 'recompress_images', field: 'recompressImages' },
	{ column: 'compress_streams', field: 'compressStreams' },
	{ column: 'subset_fonts', field: 'subsetFonts' },
] as const;

export type OptimizePass = (typeof PASSES)[number]['column'];
export type PassField = (typeof PASSES)[number]['field'];

/** The earlier stored shape: a flag per pass, where an absent pass means true. */
export type OptimizePasses = { [K in OptimizePass]?: boolean | null };

export const OPTIMIZE_PASSES: readonly OptimizePass[] = PASSES.map(({ column }) => column);

/** The passes a new installation's settings row turns on. */
export const SEEDED_PASSES: readonly OptimizePass[] = ['object_streams', 'dedup', 'compress_streams'];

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
 * True for a stored value that is none of a list, the earlier object or empty: the case
 * `activePasses` answers with every pass without anyone having asked for that. A list with
 * unknown names, or an object with non-boolean flags, keeps its own meaning.
 */
export function unreadablePasses(value: unknown): boolean {
	return value !== null && value !== undefined && !isList(value) && !isRecord(value);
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

/** The engine's `optimize` stage for a stored value. */
export function optimizeStage(stored: unknown): { op: 'optimize' } & Record<PassField, boolean> {
	const active = new Set(activePasses(stored));
	const flags = Object.fromEntries(PASSES.map(({ column, field }) => [field, active.has(column)])) as Record<PassField, boolean>;

	return { op: 'optimize', ...flags };
}

/** A stored pass list as it is, or an earlier object narrowed to the five columns; otherwise null. */
export function narrowedPasses(value: unknown): OptimizePasses | string[] | null {
	if (isList(value)) return value;
	if (!isRecord(value)) return null;

	return Object.fromEntries(
		OPTIMIZE_PASSES.map((column) => [column, typeof value[column] === 'boolean' ? value[column] : null]),
	);
}
