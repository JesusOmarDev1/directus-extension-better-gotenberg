/**
 * Hard operational ceilings (S23).
 *
 * `pdf_settings.batch_size` is an operator-controlled cap and may be absent; this
 * constant is the ceiling the code enforces even then, so a single request can never
 * accumulate an unbounded number of PDFs in memory. The UI and the API validation
 * share it so both state and enforce the same number.
 */
export const MAX_BATCH_RECORDS = 100;

/** The longest one engine request may wait; a larger stored value is clamped (S16). */
export const MAX_TIMEOUT_SECONDS = 3600;

/** The largest number of conversions one run keeps in flight (S28). */
export const MAX_CONCURRENT_CONVERSIONS = 4;

/**
 * Document conversions in flight across one API process, and how many may wait (S17).
 */
export const MAX_PROCESS_CONVERSIONS = 6;
export const MAX_QUEUED_CONVERSIONS = 32;

/** Merges in flight across one API process, and how many may wait (S17). */
export const MAX_CONCURRENT_MERGES = 2;
export const MAX_QUEUED_MERGES = 8;

/**
 * Cumulative converted-PDF input budget for one multi-record run (S1).
 *
 * The engine-response ceiling in the HTTP adapter caps each PDF at 64 MiB. A
 * multi-record ZIP or merge still holds every converted input PDF in memory, so this
 * separate fixed budget stops a legal batch from accumulating unbounded bytes. A
 * single-record download is bounded by the per-response ceiling alone.
 */
export const MAX_BATCH_PDF_MIB = 128;
export const MAX_BATCH_PDF_BYTES = MAX_BATCH_PDF_MIB * 1024 * 1024;

/**
 * Hard byte ceiling for one template logo read from Directus Files (S2).
 *
 * A logo is embedded into every document of a request as a validated data URI, so the
 * bound keeps a misconfigured large file from turning one generation into an unbounded
 * memory read. PNG and JPEG are the supported small raster formats.
 */
export const MAX_LOGO_BYTES = 512 * 1024;
