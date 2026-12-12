import { createAccountableDataPort } from '../generate/accountable.ts';
import type { DataPort } from '../generate/types.ts';

/**
 * The `DataPort` the operation hands to the shared pipeline (S4, S7).
 *
 * A Flow triggered by a content user carries that user's accountability, and the
 * operation must not require them to read `pdf_settings`: it is administrator-owned
 * operational configuration (S3), so requiring it would make every non-admin trigger
 * fail before a single record is read — the failure observed on the live host.
 *
 * `createAccountableDataPort` therefore reads settings as system and keeps every other
 * read with the trigger's accountability: records, templates, themes and the related
 * items reached through `*.*` stay permission checked, and the run folder and upload in
 * `./files.ts` keep the triggering identity too (L10).
 *
 * The shape is the one `../../src/endpoint/data.ts` uses for the editor path, through
 * the same module, so both entries read settings exactly once and exactly as system.
 */

/** What the operation reads from the context the host passes to `handler`. */
export type OperationDataContext = {
	services: unknown;
	database: unknown;
	accountability: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
};

export function operationDataPort(context: OperationDataContext): DataPort {
	// The trigger's identity, exactly as the host resolved it, and unchanged for the
	// user data reads: this only makes the settings read privileged.
	return createAccountableDataPort(context, context.accountability);
}
