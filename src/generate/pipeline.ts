import { activePasses } from '../shared/passes.ts';
import { compileTemplate, renderCompiledTemplate } from '../render/index.ts';
import { invalidConfiguration } from '../shared/errors.ts';
import { MAX_BATCH_PDF_BYTES, MAX_BATCH_RECORDS, MAX_CONCURRENT_CONVERSIONS, MAX_PROCESS_CONVERSIONS, MAX_QUEUED_CONVERSIONS } from '../shared/limits.ts';
import { t } from '../shared/i18n/index.ts';
import { parsePdfSettings } from '../shared/validation.ts';
import { batchTooLarge, batchTooLargePdf, fieldUnavailable, noRecords, recordUnreadable } from './diagnostics.ts';
import { createDocumentComposer } from './document.ts';
import { loadFonts, referencedFonts } from './fonts.ts';
import { convertHtml, mergePdfs, requestTimeoutMs, resolveBaseUrl } from './gotenberg.ts';
import { documentFilename, internalName } from './naming.ts';
import { abortError, createSlots } from './slots.ts';
import { loadTemplate, loadTheme } from './template.ts';
import { createZip } from './zip.ts';
import type { EngineStage, PdfSettings } from '../shared/validation.ts';
import type { FsPort } from './fonts.ts';
import type { CompiledTemplate } from '../render/index.ts';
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
	/** Cancels any conversion still in flight when the caller disconnects. */
	signal?: AbortSignal;
};

/** The font tree the pipeline scans once per run. */
export type FontsDependencies = {
	fs: FsPort;
	/** The directory to scan; `fonts` by default. */
	root?: string;
};

const withConversionSlot = createSlots(MAX_PROCESS_CONVERSIONS, MAX_QUEUED_CONVERSIONS, 'conversion queue full');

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
	const batchLimit = settings.batch_size ?? MAX_BATCH_RECORDS;

	if (ids.length > batchLimit) {
		throw batchTooLarge(ids.length, batchLimit, locale);
	}

	const baseUrl = resolveBaseUrl(settings.gotenberg_url, locale);
	const timeoutMs = requestTimeoutMs(settings.timeout_seconds);
	// The engine stages the validated settings ask for (S34). Default settings ask for
	// none, so every request stays exactly what it was before the settings existed.
	const settingsStages = qualityStages(settings);
	const conversionStages = settingsStages.length === 0 ? undefined : JSON.stringify(settingsStages);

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
	const compiled: { body: CompiledTemplate; header: CompiledTemplate | null; footer: CompiledTemplate | null } = {
		body: compileTemplate(template.html),
		header: template.headerHtml === null ? null : compileTemplate(template.headerHtml),
		footer: template.footerHtml === null ? null : compileTemplate(template.footerHtml),
	};

	const logo = template.logo?.dataUri ?? null;

	const rendered = records.map((record, index) => {
		const recordIdentifier = recordId(record, ids[index], index);
		const render = (nodes: CompiledTemplate): string => {
			try {
				return renderCompiledTemplate(nodes, record, { logo });
			} catch (error) {
				throw fieldUnavailable(recordIdentifier, error instanceof Error ? error : new Error(String(error)), locale);
			}
		};

		return {
			label: `record ${recordIdentifier}`,
			renderedHtml: render(compiled.body),
			// A header or footer is optional and never blocks a run when it is empty (S10).
			headerHtml: compiled.header === null ? null : render(compiled.header),
			footerHtml: compiled.footer === null ? null : render(compiled.footer),
		};
	});

	const themeCss = theme?.css ?? null;
	const compose = createDocumentComposer({
		templateCss: template.css,
		themeCss,
		// Only the families the documents name are uploaded (S19).
		fonts: referencedFonts(fonts, [
			template.css,
			themeCss,
			...rendered.flatMap((part) => [part.renderedHtml, part.headerHtml, part.footerHtml]),
		]),
		language: template.language,
		locale,
	});

	const documents = rendered.map(({ label, ...body }, index) => ({
		label,
		name: internalName(index + 1, records.length),
		...compose(body),
	}));

	const multiRecord = records.length > 1;
	let accumulatedPdfBytes = 0;
	const converted = await convertDocuments(
		documents,
		async (document, signal) => {
			const pending = convertHtml({
				http: dependencies.http,
				baseUrl,
				timeoutMs,
				html: document.html,
				assets: document.assets,
				fonts: document.fonts,
				stages: conversionStages,
				tagged: template.tagged,
				bookmarks: template.bookmarks,
				label: document.label,
				locale,
				signal,
			});

			// The conversion has taken ownership of the composed payload; keep only the
			// delivery name in the run so completed documents cannot retain their HTML.
			document.html = '';
			document.assets = [];
			document.fonts = [];
			document.label = '';

			const bytes = await pending;

			if (multiRecord) {
				accumulatedPdfBytes += bytes.byteLength;

				if (accumulatedPdfBytes > MAX_BATCH_PDF_BYTES) throw batchTooLargePdf(locale);
			}

			return bytes;
		},
		dependencies.signal,
		locale,
	);
	const files: { name: string; bytes: Uint8Array }[] = documents.map((document, index) => ({
		name: document.name,
		bytes: converted[index] as Uint8Array,
	}));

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
		const merged = await mergePdfs({
			http: dependencies.http,
			baseUrl,
			timeoutMs,
			files,
			// The merge stage first, then the same settings stages (S34).
			stages: JSON.stringify([{ op: 'merge' }, ...settingsStages]),
			locale,
			signal: dependencies.signal,
		});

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

/**
 * The engine stages the validated settings ask for (S34).
 *
 * Only what the settings name is sent: `convert-colors` for a `color_mode` other than
 * "color", and `optimize` for `optimize: true`, with its five passes read through
 * `activePasses`. A default row yields an empty list, so the engine request carries no
 * stage field at all.
 */
function qualityStages(settings: PdfSettings): EngineStage[] {
	const stages: EngineStage[] = [];

	if (settings.color_mode && settings.color_mode !== 'color') stages.push({ op: 'convert-colors', target: settings.color_mode });

	if (settings.optimize === true) {
		const passes = new Set(activePasses(settings.optimize_passes));

		stages.push({
			op: 'optimize',
			objectStreams: passes.has('object_streams'),
			dedup: passes.has('dedup'),
			recompressImages: passes.has('recompress_images'),
			compressStreams: passes.has('compress_streams'),
			subsetFonts: passes.has('subset_fonts'),
		});
	}

	return stages;
}

/** Keeps the selection order, drops blanks and repeats. */
export function uniqueIds(ids: readonly unknown[]): string[] {
	const seen = new Set<string>();
	const unique: string[] = [];

	for (const raw of ids) {
		if (raw === null || raw === undefined) continue;

		const id = String(raw).trim();

		if (id === '' || seen.has(id)) continue;

		seen.add(id);
		unique.push(id);
	}

	return unique;
}

/** Runs conversions with a bounded number in flight, keeping result order (S28). */
async function convertDocuments<T>(
	documents: readonly T[],
	convert: (document: T, signal: AbortSignal) => Promise<Uint8Array>,
	signal?: AbortSignal,
	locale?: string | null,
): Promise<Uint8Array[]> {
	const results = new Array<Uint8Array>(documents.length);
	const state: { failed: boolean; error: unknown } = { failed: false, error: undefined };
	const cancellation = new AbortController();
	const cancel = (): void => cancellation.abort();
	let next = 0;

	if (signal !== undefined) {
		if (signal.aborted) cancellation.abort();
		else signal.addEventListener('abort', cancel, { once: true });
	}

	const worker = async (): Promise<void> => {
		while (!state.failed && !cancellation.signal.aborted) {
			const index = next;
			next += 1;

			if (index >= documents.length) return;

			try {
				results[index] = await withConversionSlot(locale, cancellation.signal, () =>
					convert(documents[index] as T, cancellation.signal));
			} catch (error) {
				if (!state.failed) {
					state.failed = true;
					state.error = error;
					cancellation.abort();
				}
			}
		}
	};

	try {
		const workers = Array.from({ length: Math.min(MAX_CONCURRENT_CONVERSIONS, documents.length) }, () => worker());
		await Promise.all(workers);
	} finally {
		if (signal !== undefined) signal.removeEventListener('abort', cancel);
	}

	if (state.failed) throw state.error;
	if (signal?.aborted === true) throw abortError();

	return results;
}

function recordId(record: RecordRow, id: string | undefined, index: number): string {
	const raw = record.id ?? id ?? index + 1;

	return String(raw);
}
