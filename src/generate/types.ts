/**
 * The shapes the generation pipeline depends on.
 *
 * The pipeline never imports Directus: it reads through `DataPort`, converts through
 * `HttpPort` and returns bytes. `./directus.ts` is the only module that narrows a
 * host context into `DataPort`, and every read it makes carries the request
 * accountability (S7).
 */

/** One `pdf_templates` row, narrowed to what generation uses. */
export type TemplateRow = {
	id: string | number;
	collection: string;
	html: string | null;
	/** Optional header markup with the same syntax as the body (S10). */
	header_html: string | null;
	/** Optional footer markup with the same syntax as the body (S10). */
	footer_html: string | null;
	css: string | null;
	theme: string | number | null;
};

/** One `pdf_themes` row, narrowed to what generation uses. */
export type ThemeRow = {
	id: string | number;
	name: string | null;
	css: string | null;
};

/** The `pdf_settings` singleton, narrowed to what generation uses. */
export type SettingsRow = {
	gotenberg_url: string | null;
	filename_prefix: string | null;
	batch_size: number | null;
	timeout_seconds: number | null;
	/** `gray` converts every color of the output to grayscale; `color` keeps it (S33). */
	color_mode?: 'color' | 'gray' | null;
	/** Lossless optimization stage on the engine output (S33). */
	optimize?: boolean | null;
	/** The optimizer's five lossless passes; absent passes mean true (S33). */
	optimize_passes?: OptimizePasses | null;
};

/** The five lossless optimizer passes (S33). */
export type OptimizePasses = {
	object_streams?: boolean | null;
	dedup?: boolean | null;
	recompress_images?: boolean | null;
	compress_streams?: boolean | null;
	subset_fonts?: boolean | null;
};

/** One record as the request accountability sees it. */
export type RecordRow = Record<string, unknown>;

/**
 * Everything the pipeline reads. Every method is answered with the requesting user's
 * accountability, so "not readable" is expressed as `null` and never as a system read
 * or a silently empty field.
 */
export type DataPort = {
	readSettings(): Promise<SettingsRow | null>;
	readTemplateById(id: string | number): Promise<TemplateRow | null>;
	/** At most two candidates: enough to tell one from more than one (S4). */
	readTemplatesForCollection(collection: string): Promise<TemplateRow[]>;
	readThemeById(id: string | number): Promise<ThemeRow | null>;
	/** One entry per id, in the same order, `null` where the record is not readable. */
	readRecords(collection: string, ids: readonly string[]): Promise<readonly (RecordRow | null)[]>;
};

/** The deliverable of one endpoint response. */
export type GenerateResult = {
	bytes: Uint8Array;
	/** The operator facing name, never the internal entry name. */
	filename: string;
	contentType: string;
	count: number;
};
