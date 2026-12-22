/**
 * Hard operational ceilings (S23).
 *
 * `pdf_settings.batch_size` is an operator-controlled cap and may be absent; this
 * constant is the ceiling the code enforces even then, so a single request can never
 * accumulate an unbounded number of PDFs in memory. The UI and the API validation
 * share it so both state and enforce the same number.
 */
export const MAX_BATCH_RECORDS = 100;

/** The largest number of conversions one run keeps in flight (S28). */
export const MAX_CONCURRENT_CONVERSIONS = 4;

/**
 * Hard byte ceiling for one template logo read from Directus Files (S2).
 *
 * A logo is embedded into every document of a request as a validated data URI, so the
 * bound keeps a misconfigured large file from turning one generation into an unbounded
 * memory read. PNG and JPEG are the supported small raster formats.
 */
export const MAX_LOGO_BYTES = 512 * 1024;
