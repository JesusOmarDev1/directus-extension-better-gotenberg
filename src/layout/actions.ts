import { PASSES, isList, unreadablePasses } from '../shared/passes.ts';
import type { PassField } from '../shared/passes.ts';
import { t } from '../shared/i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from '../shared/http/errors.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { passesUnreadable, requestDownload, suggestedFilename } from '../shared/http/download.ts';
import type { ApiClient, ApiResponse, DownloadError } from '../shared/http/download.ts';

/**
 * The sidebar extension reuses the tabular layout id to join the native sidebar.
 *
 * The host exposes both the native tabular layout config and our extension's copy
 * (which carries the sidebar slot but no main component). The native config must win:
 * it owns the layout setup state (`items`, selection, pagination), and replacing it
 * with our empty copy made the native tabular view crash on remount (S43). Keep the
 * first occurrence of each id, which is the native one; our sidebar component stays
 * registered globally under `layout-sidebar-tabular`.
 */
export function dedupeLayoutsById(list: unknown): void {
	if (!Array.isArray(list)) return;

	const seen = new Set<string>();

	for (let index = 0; index < list.length; index += 1) {
		const id = String((list[index] as { id?: unknown })?.id ?? '');

		if (seen.has(id)) {
			list.splice(index, 1);
			index -= 1;
		} else {
			seen.add(id);
		}
	}
}

export type CollectionDocumentOutput = 'merged' | 'zip';

export type CollectionApiClient = ApiClient & {
	/** Absent on a client that cannot write; the save reports that as a typed failure. */
	patch?(url: string, body?: unknown): Promise<unknown>;
};

/**
 * Builds the authenticated collection endpoint URL for the selected records (S3).
 *
 * No template query is sent: the server resolves the template configured on the
 * collection and answers a localized error when it is missing.
 *
 * The query route splits `id` on commas, so one record whose key contains a comma goes to
 * the literal route: it would select other records.
 */
export function collectionDocumentUrl(
	collection: string,
	ids: readonly (string | number)[],
	output: CollectionDocumentOutput,
	language = '',
): string {
	const selection = ids.map((id) => encodeURIComponent(String(id))).join(',');
	const target = ids.length === 1 && String(ids[0]).includes(',') ? `/${selection}?` : `?id=${selection}&`;

	return `/pdf-studio/document/${encodeURIComponent(collection)}${target}output=${encodeURIComponent(output)}${language && `&lang=${encodeURIComponent(language)}`}`;
}

/** Whether a selection is above the hard batch ceiling (S23). */
export function exceedsBatchCeiling(count: number, ceiling = MAX_BATCH_RECORDS): boolean {
	return count > ceiling;
}

/**
 * The configured `batch_size`, capped at the hard ceiling (S25). A user who cannot read
 * the settings gets the ceiling; the endpoint still enforces the configured value.
 */
export async function loadBatchLimit(api: CollectionApiClient): Promise<number> {
	try {
		const response = await api.get('/items/pdf_settings', { params: { fields: 'batch_size' } });
		const size = settingsRow(response?.data)?.batch_size;

		return typeof size === 'number' && Number.isInteger(size) && size >= 1 ? Math.min(size, MAX_BATCH_RECORDS) : MAX_BATCH_RECORDS;
	} catch {
		return MAX_BATCH_RECORDS;
	}
}

/** A failed collection document request, keeping both the status and the localized cause (S22). */
export class CollectionDocumentError extends Error {
	readonly status: number | null;
	readonly serverMessage: string | null;

	constructor(status: number | null, serverMessage: string | null, cause?: unknown) {
		super(serverMessage ?? 'The collection document could not be generated.', { cause });
		this.name = 'CollectionDocumentError';
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

/** Requests a batch document as a Blob and keeps the server-provided filename (S3). */
export async function requestCollectionDocument(
	api: CollectionApiClient,
	input: {
		collection: string;
		ids: readonly (string | number)[];
		output: CollectionDocumentOutput;
		language?: string;
		locale?: string | null;
		signal?: AbortSignal;
	},
): Promise<{ blob: Blob; filename: string; unreadablePasses?: true }> {
	const url = collectionDocumentUrl(input.collection, input.ids, input.output, input.language);
	let response: ApiResponse;

	if (input.ids.length > 1 && input.ids.some((id) => String(id).includes(','))) {
		throw new CollectionDocumentError(null, t(input.locale, 'layout.pdf.comma_key'));
	}

	try {
		response = await requestDownload(api, url, input);
	} catch (error) {
		const failure = error as DownloadError;

		throw new CollectionDocumentError(failure.status, failure.serverMessage, failure.cause);
	}

	if (!(response.data instanceof Blob)) {
		throw new Error('The document response is not a Blob.');
	}

	return {
		blob: response.data,
		filename: suggestedFilename(response.headers?.['content-disposition'] ?? null),
		...(passesUnreadable(response) && { unreadablePasses: true as const }),
	};
}

const COLOR_MODES = ['color', 'gray', 'cmyk', 'rgb'] as const;

export type AdvancedColorMode = (typeof COLOR_MODES)[number];

/** The five lossless optimizer passes, named as the panel edits them (S33/S35). */
export type AdvancedPasses = Record<PassField, boolean>;

/** The advanced settings form state, with the engine defaults already applied. */
export type AdvancedSettings = {
	colorMode: AdvancedColorMode;
	optimize: boolean;
	passes: AdvancedPasses;
	unreadablePasses?: true;
};

/** What the settings row carries for the three fields: a value may be absent or malformed. */
export type AdvancedSettingsState = {
	colorMode: AdvancedColorMode | null;
	optimize: boolean | null;
	passes: { [K in keyof AdvancedPasses]: boolean | null };
	/** The stored passes are unusable (S19), so the form's ticks are not what the row holds. */
	unreadablePasses?: true;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function booleanOrNull(value: unknown): boolean | null {
	return typeof value === 'boolean' ? value : null;
}

/**
 * The singleton row inside a `GET /items/pdf_settings` response (S35).
 *
 * The API answers a singleton as an object and some shapes wrap it in an array; an
 * empty object is what a singleton with no row returns, so it counts as no row.
 */
function settingsRow(body: unknown): Record<string, unknown> | null {
	const payload = isRecord(body) && 'data' in body ? body.data : body;
	const row = Array.isArray(payload) ? payload[0] : payload;

	return isRecord(row) && Object.keys(row).length > 0 ? row : null;
}

function normalizePasses(value: unknown): AdvancedSettingsState['passes'] {
	const source = isRecord(value) ? value : {};
	const passes = {} as AdvancedSettingsState['passes'];

	for (const { field, column } of PASSES) {
		passes[field] = isList(value) ? value.includes(column) : booleanOrNull(source[column]);
	}

	return passes;
}

/**
 * Reads the `pdf_settings` singleton for the advanced panel (S35).
 *
 * Every malformed field falls back to `null` (the engine default) instead of failing the
 * panel. A failed request or a missing row also answers `null`, which is how the panel
 * knows to show itself disabled without breaking the download actions beside it.
 */
export async function loadAdvancedSettings(api: CollectionApiClient): Promise<AdvancedSettingsState | null> {
	let response: { data: unknown };

	try {
		response = await api.get('/items/pdf_settings');
	} catch {
		return null;
	}

	const row = settingsRow(response?.data);

	if (row === null) return null;

	return {
		colorMode: COLOR_MODES.find((mode) => mode === row.color_mode) ?? null,
		optimize: booleanOrNull(row.optimize),
		passes: normalizePasses(row.optimize_passes),
		...(unreadablePasses(row.optimize_passes) && { unreadablePasses: true as const }),
	};
}

/** A failed advanced-settings write, keeping the API status and localized cause (S35). */
export class AdvancedSettingsError extends Error {
	readonly status: number | null;
	readonly serverMessage: string | null;

	constructor(status: number | null, serverMessage: string | null) {
		super(serverMessage ?? 'The PDF Studio advanced settings could not be saved.');
		this.name = 'AdvancedSettingsError';
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

type AdvancedSettingsBody = {
	color_mode?: AdvancedColorMode;
	optimize?: boolean;
	optimize_passes?: string[];
};

/** Unusable stored passes that generation would warn about: saving replaces them (S19). */
function rewritesPasses(baseline: AdvancedSettings, form: AdvancedSettings): boolean {
	return baseline.unreadablePasses === true && form.optimize;
}

/**
 * The patch body: only the `pdf_settings` columns whose value changed from the loaded
 * baseline (S33/S35). Columns the row omitted or left untouched are not overwritten;
 * two editors changing the same column still last-write as before.
 */
function advancedSettingsBody(baseline: AdvancedSettings, settings: AdvancedSettings): AdvancedSettingsBody {
	const body: AdvancedSettingsBody = {};

	if (settings.colorMode !== baseline.colorMode) body.color_mode = settings.colorMode;
	if (settings.optimize !== baseline.optimize) body.optimize = settings.optimize;

	if (rewritesPasses(baseline, settings) || PASSES.some(({ field }) => settings.passes[field] !== baseline.passes[field])) {
		body.optimize_passes = PASSES.filter(({ field }) => settings.passes[field]).map(({ column }) => column);
	}

	return body;
}

/** Writes only the changed advanced settings columns to the singleton row (S35). */
export async function saveAdvancedSettings(
	api: CollectionApiClient,
	settings: AdvancedSettings,
	baseline: AdvancedSettings,
): Promise<true> {
	if (typeof api.patch !== 'function') throw new AdvancedSettingsError(null, null);

	try {
		await api.patch('/items/pdf_settings', advancedSettingsBody(baseline, settings));
	} catch (cause) {
		throw new AdvancedSettingsError(apiFailureStatus(cause), await extractApiErrorMessage(cause));
	}

	return true;
}

/** The form's starting values, i.e. what the engine applies when the row is empty (S33/S35). */
export function advancedSettingsForm(state: AdvancedSettingsState | null): AdvancedSettings {
	return {
		colorMode: state?.colorMode ?? 'color',
		// Generation optimizes only on `true`, so an empty value shows as off.
		optimize: state?.optimize ?? false,
		passes: Object.fromEntries(PASSES.map(({ field }) => [field, state?.passes[field] ?? true])) as AdvancedPasses,
		...(state?.unreadablePasses && { unreadablePasses: true as const }),
	};
}

/** Whether the form differs from what the row already holds (S35). */
export function advancedSettingsDirty(baseline: AdvancedSettings, form: AdvancedSettings): boolean {
	if (baseline.colorMode !== form.colorMode || baseline.optimize !== form.optimize) return true;
	if (rewritesPasses(baseline, form)) return true;

	return PASSES.some(({ field }) => baseline.passes[field] !== form.passes[field]);
}

/** How many of the five optimizer passes are active (S2). */
export function activeAdvancedPasses(passes: AdvancedPasses): number {
	return PASSES.filter(({ field }) => passes[field]).length;
}

/** Whether the save action is usable: loaded, editable, changed and not busy (S35). */
export function canSaveAdvancedSettings(state: {
	loading: boolean;
	available: boolean;
	dirty: boolean;
	pending: boolean;
}): boolean {
	return !state.loading && state.available && state.dirty && !state.pending;
}

export type AdvancedSaveState = 'saving' | 'dirty' | 'saved' | 'clean';

/** What the Save row and the settings subtitle report (S18); an edit outranks an earlier save. */
export function advancedSaveState(state: { pending: boolean; dirty: boolean; saved: boolean }): AdvancedSaveState {
	if (state.pending) return 'saving';
	if (state.dirty) return 'dirty';

	return state.saved ? 'saved' : 'clean';
}

/** The "N of 5" summary for the collapsible steps group (S2). */
export function advancedPassesSummary(locale: unknown, passes: AdvancedPasses): string {
	return t(locale, 'layout.pdf.advanced.passes_summary', {
		active: activeAdvancedPasses(passes),
		total: PASSES.length,
	});
}
