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
