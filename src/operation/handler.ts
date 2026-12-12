import { DEFAULT_LOCALE } from '../shared/i18n/index.ts';
import { getFailure, isReady } from '../shared/readiness.ts';
import { invalidConfiguration, notReady } from '../shared/errors.ts';
import { noRecords, uploadFailed } from '../generate/diagnostics.ts';
import { createHttpPort } from '../generate/http.ts';
import { createFontsSource } from '../generate/fonts-node.ts';
import { generate } from '../generate/pipeline.ts';
import { operationDataPort } from './data.ts';
import { createFilesPort } from './files.ts';
import { parseOperationOptions } from '../shared/validation.ts';
import { parseRecordIds, runFolderName } from './options.ts';
import type { FontsDependencies } from '../generate/pipeline.ts';
import type { DataPort } from '../generate/types.ts';
import type { HttpPort } from '../generate/gotenberg.ts';
import type { OperationDataContext } from './data.ts';
import type { FilesPort } from './files.ts';

/**
 * The operation handler, kept free of the Directus SDK so it is testable with ports.
 *
 * Order matters and is part of the contract: the readiness gate fails closed before
 * anything is read, generation completes in memory before a folder exists, and only
 * a complete deliverable is uploaded. There is no delete path (L3).
 */

export type FlowOperationOptions = {
	/** Collection the selected records belong to; may come from the trigger payload. */
	collection?: string | null;
	/** Selected ids, or the whole trigger payload. */
	ids?: unknown;
	/** Template id; empty resolves the template from the record collection. */
	template?: string | null;
	/** `zip` (default) or `merged`. */
	output?: 'zip' | 'merged' | string | null;
	/** Operator override for the readable part of the filename. */
	filename_suffix?: string | null;
	/** Language of the diagnostics this run reports (S11); absent means `en-US`. */
	locale?: string | null;
};

/** What the operation needs from the context the host passes to `handler`. */
export type FlowOperationContext = OperationDataContext;

/** Ports a test (or the endpoint) may replace; production builds them from `context`. */
export type OperationPorts = {
	data?: DataPort;
	http?: HttpPort;
	files?: FilesPort;
	/** The operator's font tree (S13); production resolves it from the host. */
	fonts?: FontsDependencies | null;
	now?: () => Date;
};

export type FlowOperationResult = {
	file_id: string;
	filename: string;
	count: number;
};

export async function runFlowOperation(
	rawOptions: FlowOperationOptions,
	context: FlowOperationContext,
	ports: OperationPorts = {},
): Promise<FlowOperationResult> {
	if (!isReady()) throw notReady(getFailure());

	// The Flow supplies these, so they are parsed before use (S12): an option the
	// operation cannot honour is a caller diagnostic, not a generation attempt.
	const options = parseOperationOptions(rawOptions);
	const locale = (options.locale ?? '').trim() || DEFAULT_LOCALE;
	const parsed = parseRecordIds(options.ids);
	const collection = (options.collection ?? parsed.collection ?? '').trim();

	if (collection === '') {
		throw invalidConfiguration(
			'The PDF Studio operation needs the collection the selected records belong to. Set the collection option on the operation, or map a trigger payload that carries it.',
		);
	}

	if (parsed.ids.length === 0) throw noRecords(locale);

	// One composed port: `pdf_settings` is read as system, every user data read keeps
	// the trigger's accountability (see `./data.ts`).
	const data = ports.data ?? operationDataPort(context);
	const http = ports.http ?? createHttpPort();
	const files = ports.files ?? createFilesPort(context);
	const fonts = ports.fonts === undefined ? createFontsSource() : ports.fonts;
	const now = ports.now ?? (() => new Date());

	// A failure here throws before the Files port is touched: the run leaves nothing.
	const result = await generate(
		{
			collection,
			ids: parsed.ids,
			templateId: options.template ?? null,
			output: options.output ?? null,
			filenameSuffix: options.filename_suffix ?? null,
			locale,
		},
		{ data, http, fonts },
	);

	try {
		const folder = await files.openRunFolder(runFolderName(now()));
		const fileId = await files.upload({
			filename: result.filename,
			bytes: result.bytes,
			contentType: result.contentType,
			folder,
		});

		return { file_id: fileId, filename: result.filename, count: result.count };
	} catch (error) {
		throw uploadFailed(error instanceof Error ? error : new Error(String(error)), locale);
	}
}
