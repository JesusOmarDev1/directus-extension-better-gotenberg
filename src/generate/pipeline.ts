import { renderTemplate } from '../render/index.ts';
import { invalidConfiguration } from '../shared/errors.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { t } from '../shared/i18n/index.ts';
import { parsePdfSettings } from '../shared/validation.ts';
import { batchTooLarge, fieldUnavailable, noRecords, recordUnreadable } from './diagnostics.ts';
import { composeDocument } from './document.ts';
import { loadFonts } from './fonts.ts';
import { convertHtml, mergePdfs, requestTimeoutMs, resolveBaseUrl } from './gotenberg.ts';
import { documentFilename, internalName } from './naming.ts';
import { loadTemplate, loadTheme } from './template.ts';
import { createZip } from './zip.ts';
import type { FsPort } from './fonts.ts';
import type { DataPort, GenerateResult, RecordRow } from './types.ts';
import type { HttpPort } from './gotenberg.ts';

/**
 * The shared generation pipeline.
 *
 * The endpoint calls this function: it resolves the template, reads the records and
 * the theme with the caller's `DataPort` (which carries the request accountability),
 * renders, converts through `HttpPort`, and returns one deliverable — a PDF, a merged
 * PDF, or a ZIP of separate PDFs.
 *
 * It performs no I/O itself and owns no host state: everything leaves as the return
 * value, so a failure anywhere discards the whole run and the caller receives no bytes.
 */

export type GenerateRequest = {
	collection: string;
	ids: readonly string[];
	/** The template query value; empty resolves from the record collection. */
	templateId?: string | null;
	/** `zip` (default) keeps one PDF per record; `merged` asks the engine to merge. */
	output?: 'zip' | 'merged' | string | null;
	/** The operator's filename suffix override. */
	filenameSuffix?: string | null;
	/** The requester's locale for diagnostics (S11); absent means `en-US`. */
	locale?: string | null;
};

export type GenerateDependencies = {
	data: DataPort;
	http: HttpPort;
	/**
	 * Where the operator's font files are (S13). Absent means "this caller delivers no
	 * fonts": the preview path and a test that does not exercise fonts send none.
	 */
	fonts?: FontsDependencies | null;
};

/** The font tree the pipeline scans once per run. */
export type FontsDependencies = {
	fs: FsPort;
	/** The directory to scan; `fonts` by default. */
	root?: string;
};

export async function generate(request: GenerateRequest, dependencies: GenerateDependencies): Promise<GenerateResult> {
	const locale = request.locale;
	const collection = request.collection.trim();

	if (collection === '') throw invalidConfiguration(t(locale, 'collection.absent'));

	const ids = uniqueIds(request.ids);

	if (ids.length === 0) throw noRecords(locale);

	const row = await dependencies.data.readSettings();

	if (row === null) throw invalidConfiguration(t(locale, 'settings.row_missing'));

	// The row is untyped at the boundary, so it is parsed before a single value is used
	// (S12); a malformed setting is reported by field instead of reaching the engine.
	const settings = parsePdfSettings(row);
	const configuredBatchSize = settings.batch_size;
	const batchLimit = typeof configuredBatchSize === 'number' && configuredBatchSize > 0 && configuredBatchSize < MAX_BATCH_RECORDS
		? configuredBatchSize
		: MAX_BATCH_RECORDS;

	if (ids.length > batchLimit) {
		throw batchTooLarge(ids.length, batchLimit, locale);
	}

	const baseUrl = resolveBaseUrl(settings.gotenberg_url, locale);
	const timeoutMs = requestTimeoutMs(settings.timeout_seconds);

	const template = await loadTemplate(dependencies.data, { collection, templateId: request.templateId, locale });
	const theme = await loadTheme(dependencies.data, template.theme, locale);

	const rows = await dependencies.data.readRecords(collection, ids);
	const missing = ids.filter((id, index) => rows[index] === null || rows[index] === undefined);

	if (missing.length > 0) throw recordUnreadable(ids.length, missing, locale);

	const records = rows.map((row) => row as RecordRow);

	// The font tree is read once for the whole run: every document of a batch addresses
	// the same parts, and the directory is not scanned again per record.
	const fonts = dependencies.fonts === undefined || dependencies.fonts === null
		? []
		: await loadFonts(dependencies.fonts.fs, { root: dependencies.fonts.root, locale });

	// Compose every document before converting any of them: a template or asset mistake
	// costs nothing, and the engine is not called for a run that cannot complete.
	const documents = records.map((record, index) => {
		const recordIdentifier = recordId(record, ids[index], index);
		const label = `record ${recordIdentifier}`;
		const render = (source: string): string => {
			try {
				return renderTemplate(source, record);
			} catch (error) {
				throw fieldUnavailable(recordIdentifier, error instanceof Error ? error : new Error(String(error)), locale);
			}
		};

		return {
			label,
			name: internalName(index + 1, records.length),
			...composeDocument({
				renderedHtml: render(template.html),
				// A header or footer is optional and never blocks a run when it is empty (S10).
				headerHtml: template.headerHtml === null ? null : render(template.headerHtml),
				footerHtml: template.footerHtml === null ? null : render(template.footerHtml),
				templateCss: template.css,
				themeCss: theme?.css ?? null,
				fonts,
				locale,
			}),
		};
	});

	const files: { name: string; bytes: Uint8Array }[] = [];

	for (const document of documents) {
		files.push({
			name: document.name,
			bytes: await convertHtml({
				http: dependencies.http,
				baseUrl,
				timeoutMs,
				html: document.html,
				assets: document.assets,
				fonts: document.fonts,
				label: document.label,
				locale,
			}),
		});
	}

	const prefix = settings.filename_prefix;
	const override = request.filenameSuffix;

	if (files.length === 1) {
		const only = files[0] as (typeof files)[number];

		return {
			bytes: only.bytes,
			filename: documentFilename({ prefix, override, record: records[0], count: 1, contentType: 'application/pdf' }),
			contentType: 'application/pdf',
			count: 1,
		};
	}

	if (request.output === 'merged') {
		const merged = await mergePdfs({ http: dependencies.http, baseUrl, timeoutMs, files, locale });

		return {
			bytes: merged,
			filename: documentFilename({ prefix, override, record: records[0], count: files.length, contentType: 'application/pdf' }),
			contentType: 'application/pdf',
			count: files.length,
		};
	}

	return {
		bytes: createZip(files),
		filename: documentFilename({ prefix, override, record: records[0], count: files.length, contentType: 'application/zip' }),
		contentType: 'application/zip',
		count: files.length,
	};
}

/** Keeps the selection order, drops blanks and repeats. */
function uniqueIds(ids: readonly string[]): string[] {
	const seen = new Set<string>();
	const unique: string[] = [];

	for (const raw of ids) {
		const id = String(raw).trim();

		if (id === '' || seen.has(id)) continue;

		seen.add(id);
		unique.push(id);
	}

	return unique;
}

function recordId(record: RecordRow, id: string | undefined, index: number): string {
	const raw = record.id ?? id ?? index + 1;

	return String(raw);
}
