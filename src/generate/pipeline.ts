import { optimizeStage } from '../shared/passes.ts';
import { invalidConfiguration } from '../shared/errors.ts';
import { MAX_BATCH_PDF_BYTES, MAX_BATCH_RECORDS, MAX_CONCURRENT_CONVERSIONS } from '../shared/limits.ts';
import { wording } from '../shared/i18n/index.ts';
import { parsePdfSettings } from '../shared/validation.ts';
import {
	batchTooLarge,
	batchTooLargePdf,
	noRecords,
	passwordEmpty,
	passwordMergeRefused,
	passwordUnreadable,
	recordUnreadable,
} from './diagnostics.ts';
import { createDocumentComposer } from './document.ts';
import { loadFonts, referencedFonts } from './fonts.ts';
import { convertHtml, mergePdfs, requestTimeoutMs, resolveBaseUrl } from './gotenberg.ts';
import { documentFilename, internalName } from './naming.ts';
import { abortError, withConversionSlot, withMergeSlot } from './slots.ts';
import { createRecordRenderer, loadChoices } from './record.ts';
import { loadImages } from './images.ts';
import { applyTranslations, runLanguage } from './translations.ts';
import { loadTemplate, loadTheme } from './template.ts';
import { createZip } from './zip.ts';
import type { EngineStage, PdfSettings } from '../shared/validation.ts';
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
	/** The requested language; empty means the template's own (S16). */
	language?: string | null;
	/**
	 * `zip` (default) keeps one PDF per record; `merged` asks the engine to merge;
	 * `preview` is one record for the Studio dialog, never encrypted.
	 */
	output?: 'zip' | 'merged' | 'preview' | string | null;
	/** The operator's filename suffix override. */
	filenameSuffix?: string | null;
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

export async function generate(request: GenerateRequest, dependencies: GenerateDependencies): Promise<GenerateResult> {
	const collection = request.collection.trim();

	if (collection === '') throw invalidConfiguration(wording('collection.absent'));

	const ids = uniqueIds(request.ids);

	if (ids.length === 0) throw noRecords();

	const row = await dependencies.data.readSettings();

	if (row === null) throw invalidConfiguration(wording('settings.row_missing'));

	// The row is untyped at the boundary, so it is parsed before a single value is used
	// (S12); a malformed setting is reported by field instead of reaching the engine.
	const settings = parsePdfSettings(row);
	const batchLimit = settings.batch_size ?? MAX_BATCH_RECORDS;

	if (ids.length > batchLimit) {
		throw batchTooLarge(ids.length, batchLimit);
	}

	const baseUrl = resolveBaseUrl(settings.gotenberg_url);
	const timeoutMs = requestTimeoutMs(settings.timeout_seconds);
	const quality = qualityStages(settings);
	// Only a run that optimizes reads the passes, so only that run reports them.
	const warned = settings.optimize === true && row.unreadable_passes === true ? { unreadablePasses: true as const } : {};
	const prefix = settings.filename_prefix;
	const override = request.filenameSuffix;

	const loaded = await loadTemplate(dependencies.data, { collection, templateId: request.templateId });
	const language = runLanguage(request.language, loaded.language);
	const template = { ...loaded, language: language.document };
	const theme = await loadTheme(dependencies.data, template.theme);
	const { passwordField } = template;
	const mergedSeveral = ids.length > 1 && request.output === 'merged';

	if (passwordField !== null && mergedSeveral) throw passwordMergeRefused();

	const renderRecord = createRecordRenderer(template, { watermark: true });
	const rows = await dependencies.data.readRecords(collection, ids, renderRecord.reads);
	const missing = ids.filter((id, index) => rows[index] === null || rows[index] === undefined);

	if (missing.length > 0) throw recordUnreadable(ids.length, missing);

	const records = rows.map((row) => row as RecordRow);

	const translations = await dependencies.data.readTranslations(collection, renderRecord.reads.paths);

	applyTranslations(records, translations, language.wanted);

	// The font tree is read once for the whole run: every document of a batch addresses
	// the same parts, and the directory is not scanned again per record.
	const fonts = dependencies.fonts === undefined || dependencies.fonts === null
		? []
		: await loadFonts(dependencies.fonts.fs, { root: dependencies.fonts.root });

	const images = await loadImages(
		renderRecord,
		records.map((record, index) => ({ record, id: recordId(record, ids[index], index) })),
		dependencies.data,
		dependencies.signal,
	);

	const choices = await loadChoices(renderRecord, dependencies.data, collection, language.labels);

	// Compose every document before converting any of them: a template or asset mistake
	// costs nothing, and the engine is not called for a run that cannot complete.
	const rendered = records.map((record, index) => {
		const recordIdentifier = recordId(record, ids[index], index);

		// Read for a preview too: it must not open for someone who cannot read the password.
		const password = passwordField === null ? template.password : readPassword(record, passwordField, recordIdentifier);
		const named = withoutField(record, passwordField);
		// An entry of a ZIP is titled as it would be if downloaded alone.
		const title = pdfTitle(documentFilename({ prefix, override, record: named, count: 1, contentType: 'application/pdf' }));

		return {
			label: `record ${recordIdentifier}`,
			title,
			// The engine cannot merge encrypted parts: a merged file is encrypted as a whole.
			password: request.output === 'preview' || mergedSeveral ? null : password,
			...renderRecord(record, recordIdentifier, images, choices),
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
		badges: renderRecord.reads.badges,
	});

	const documents = rendered.map(({ label, title, watermark, password, ...body }, index) => ({
		label,
		stages: JSON.stringify(recordStages(quality, title, watermark, password)),
		secret: password !== null,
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
				stages: document.stages,
				secret: document.secret,
				tagged: template.tagged,
				bookmarks: template.bookmarks,
				label: document.label,
				signal,
			});

			// The conversion has taken ownership of the composed payload; keep only the
			// delivery name in the run so completed documents cannot retain their HTML.
			document.html = '';
			document.assets = [];
			document.fonts = [];
			document.label = '';
			document.stages = '';

			const bytes = await pending;

			if (multiRecord) {
				accumulatedPdfBytes += bytes.byteLength;

				if (accumulatedPdfBytes > MAX_BATCH_PDF_BYTES) throw batchTooLargePdf();
			}

			return bytes;
		},
		dependencies.signal,
	);
	const files: { name: string; bytes: Uint8Array }[] = documents.map((document, index) => ({
		name: document.name,
		bytes: converted[index] as Uint8Array,
	}));

	const guarded = passwordField === null && template.password === null ? {} : { protected: true as const };
	const first = withoutField(records[0] as RecordRow, passwordField);

	if (files.length === 1) {
		const only = files[0] as (typeof files)[number];

		return {
			bytes: only.bytes,
			filename: documentFilename({ prefix, override, record: first, count: 1, contentType: 'application/pdf' }),
			contentType: 'application/pdf',
			count: 1,
			...guarded,
			...warned,
		};
	}

	if (request.output === 'merged') {
		const filename = documentFilename({ prefix, override, record: records[0], count: files.length, contentType: 'application/pdf' });
		const merged = await withMergeSlot(dependencies.signal, () => mergePdfs({
			http: dependencies.http,
			baseUrl,
			timeoutMs,
			files,
			stages: JSON.stringify(mergeStages(quality, pdfTitle(filename), template.password)),
			secret: template.password !== null,
			signal: dependencies.signal,
		}));

		return {
			bytes: merged,
			filename,
			contentType: 'application/pdf',
			count: files.length,
			...guarded,
			...warned,
		};
	}

	return {
		bytes: createZip(files),
		...guarded,
		...warned,
		filename: documentFilename({ prefix, override, record: records[0], count: files.length, contentType: 'application/zip' }),
		contentType: 'application/zip',
		count: files.length,
	};
}

/** The watermark drawn over every page: gray, translucent and diagonal. */
const WATERMARK_STYLE = { position: 'center', rotation: 45, opacity: 0.2, color: '#808080', fontSize: 48 };

/**
 * The engine stages after one conversion (S34). The order is the engine's: color
 * conversion, optimizer, metadata, stamp. The watermark is stamped here, per record,
 * because its text is the record's own; the engine prints it literally.
 */
function recordStages(
	quality: readonly EngineStage[],
	title: string,
	watermark: string | undefined,
	password: string | null,
): EngineStage[] {
	const stages: EngineStage[] = [...quality, { op: 'set-metadata', title }];

	if (watermark) stages.push({ op: 'stamp-text', text: watermark, ...WATERMARK_STYLE });
	// Always last: the engine lets nothing that changes the file follow it.
	if (password !== null) stages.push({ op: 'encrypt', userPassword: password });

	return stages;
}

/**
 * The stages over the merged file, starting with the merge itself. The quality stages
 * run again on purpose: after a merge, `optimize` still deduplicates what the separate
 * documents repeat. The pages already carry their watermark. A fixed password encrypts last.
 */
function mergeStages(quality: readonly EngineStage[], title: string, password: string | null): EngineStage[] {
	const stages: EngineStage[] = [{ op: 'merge' }, ...quality, { op: 'set-metadata', title }];

	if (password !== null) stages.push({ op: 'encrypt', userPassword: password });

	return stages;
}

/**
 * The record's own password. A field the requester may not read is absent from the row,
 * and a concealed one arrives masked: encrypting with the mask would protect nothing.
 */
function readPassword(record: RecordRow, field: string, id: string): string {
	const value = Object.hasOwn(record, field) ? record[field] : undefined;

	if (value === undefined || value === '**********') throw passwordUnreadable(id, field);
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	if (typeof value === 'string' && value.trim() !== '') return value;

	throw passwordEmpty(id, field);
}

/** The record as filenames and titles may see it: without its password. */
function withoutField(record: RecordRow, field: string | null): RecordRow {
	return field === null ? record : Object.fromEntries(Object.entries(record).filter(([name]) => name !== field));
}

/** The PDF title is the download filename without its extension (S3). */
function pdfTitle(filename: string): string {
	return filename.replace(/\.pdf$/, '');
}

/** Only what the settings name: a color conversion, and the optimizer with its passes. */
function qualityStages(settings: PdfSettings): EngineStage[] {
	const stages: EngineStage[] = [];

	if (settings.color_mode && settings.color_mode !== 'color') stages.push({ op: 'convert-colors', target: settings.color_mode });

	if (settings.optimize === true) stages.push(optimizeStage(settings.optimize_passes));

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
				results[index] = await withConversionSlot(cancellation.signal, () =>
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
