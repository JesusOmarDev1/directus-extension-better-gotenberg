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

/**
 * Template images (S12). Sizes are of the bytes embedded, after Directus resized them, and
 * every copy counts: the markup repeats the data URI. One document stays far below the
 * engine's 200 MB request limit, and a batch of 100 records may hold 640 KiB of images each.
 */
export const MAX_IMAGE_MIB = 4;
export const MAX_IMAGE_BYTES = MAX_IMAGE_MIB * 1024 * 1024;
export const MAX_DOCUMENT_IMAGE_MIB = 16;
export const MAX_DOCUMENT_IMAGE_BYTES = MAX_DOCUMENT_IMAGE_MIB * 1024 * 1024;
export const MAX_RUN_IMAGE_MIB = 64;
export const MAX_RUN_IMAGE_BYTES = MAX_RUN_IMAGE_MIB * 1024 * 1024;

/** Image files one run reads at once; Directus refuses transforms beyond its own queue. */
export const MAX_CONCURRENT_IMAGE_READS = 4;

/** Pixels fetched per CSS pixel of the requested box, for print. */
export const IMAGE_DENSITY = 2;

/** The box in pixels of an image with no width and no height: about an A4 text width at 2x. */
export const DEFAULT_IMAGE_PIXELS = 1600;

/** What parsing one markup fragment may build: tree nodes, and elements open at once. */
export const MAX_HTML_NODES = 500_000;
export const MAX_OPEN_ELEMENTS = 512;

/** Distinct sizes one run may ask of the same image file: each one is a resize Directus stores. */
export const MAX_IMAGE_SIZES = 10;

/** JSON-RPC messages one MCP request may carry: each tool call in a batch runs at once. */
export const MAX_MCP_MESSAGES = 10;
