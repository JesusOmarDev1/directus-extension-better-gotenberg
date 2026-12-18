import { resolveLocale } from '../shared/i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from '../shared/http/errors.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { fetchTemplatesForCollection, suggestedFilename } from '../interface/actions.ts';
import type { TemplateRow } from '../interface/actions.ts';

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

export type CollectionApiClient = {	get(url: string, config?: Record<string, unknown>): Promise<{ data: unknown; headers?: Record<string, string> }>;
	/** Absent on a client that cannot write; the save reports that as a typed failure. */
	patch?(url: string, body?: unknown): Promise<unknown>;
};

/** Builds the authenticated collection endpoint URL for the selected records. */
export function collectionDocumentUrl(
	collection: string,
	ids: readonly (string | number)[],
	output: CollectionDocumentOutput,
	templateId?: string | number | null,
): string {
	const selection = ids.map((id) => encodeURIComponent(String(id))).join(',');
	let query = `id=${selection}&output=${encodeURIComponent(output)}`;
	const template = templateId === null || templateId === undefined ? '' : String(templateId).trim();

	if (template !== '') query += `&template=${encodeURIComponent(template)}`;

	return `/pdf-studio/document/${encodeURIComponent(collection)}?${query}`;
}

/** The template option the sidebar opens with: the only template, or a still-readable choice. */
export function collectionTemplateSelection(
	rows: readonly Pick<TemplateRow, 'id'>[],
	selectedId: string | number | null | undefined,
): string {
	if (rows.length === 1) return String(rows[0]!.id);
	if (rows.length === 0) return '';

	const normalized = selectedId === null || selectedId === undefined ? '' : String(selectedId);

	return rows.some((row) => String(row.id) === normalized) ? normalized : '';
}

/** Whether a selection is above the hard batch ceiling (S23). */
export function exceedsBatchCeiling(count: number, ceiling = MAX_BATCH_RECORDS): boolean {
	return count > ceiling;
}

/** Fetches the readable templates for one collection, paginated and filtered client-side (S21). */
export async function fetchCollectionTemplates(api: CollectionApiClient, collection: string): Promise<TemplateRow[]> {
	return fetchTemplatesForCollection(api, collection);
}

/** A failed collection document request, keeping both the status and the localized cause (S22). */
export class CollectionDocumentError extends Error {
	readonly status: number | null;
	readonly serverMessage: string | null;

	constructor(status: number | null, serverMessage: string | null) {
		super(serverMessage ?? 'The collection document could not be generated.');
		this.name = 'CollectionDocumentError';
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

/** Requests a batch document as a Blob and keeps the server-provided filename. */
export async function requestCollectionDocument(
	api: CollectionApiClient,
	input: {
		collection: string;
		ids: readonly (string | number)[];
		output: CollectionDocumentOutput;
		templateId?: string | number | null;
		locale?: string | null;
	},
): Promise<{ blob: Blob; filename: string }> {
	const url = collectionDocumentUrl(input.collection, input.ids, input.output, input.templateId);
	const locale = resolveLocale(input.locale);
	let response: { data: unknown; headers?: Record<string, string> };

	try {
		response = await api.get(url, {
			responseType: 'blob',
			headers: { 'Directus-Locale': locale },
		});
	} catch (cause) {
		throw new CollectionDocumentError(apiFailureStatus(cause), await extractApiErrorMessage(cause));
	}

	if (!(response.data instanceof Blob)) {
		throw new Error('The document response is not a Blob.');
	}

	return {
		blob: response.data,
		filename: suggestedFilename(response.headers?.['content-disposition'] ?? null),
	};
}

/** Gives the browser a native download for an object URL and releases it afterwards. */
export function triggerDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');

	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type AdvancedColorMode = 'color' | 'gray';

/** The five lossless optimizer passes, named as the panel edits them (S33/S35). */
export type AdvancedPasses = {
	objectStreams: boolean;
	dedup: boolean;
	recompressImages: boolean;
	compressStreams: boolean;
	subsetFonts: boolean;
};

/** The advanced settings form state, with the engine defaults already applied. */
export type AdvancedSettings = {
	colorMode: AdvancedColorMode;
	optimize: boolean;
	passes: AdvancedPasses;
};

/** What the settings row carries for the three fields: a value may be absent or malformed. */
export type AdvancedSettingsState = {
	colorMode: AdvancedColorMode | null;
	optimize: boolean | null;
	passes: { [K in keyof AdvancedPasses]: boolean | null };
};

/** The panel field name and the `pdf_settings` column it reads and writes (S33). */
const ADVANCED_PASSES = [
	['objectStreams', 'object_streams'],
	['dedup', 'dedup'],
	['recompressImages', 'recompress_images'],
	['compressStreams', 'compress_streams'],
	['subsetFonts', 'subset_fonts'],
] as const;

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

	for (const [field, column] of ADVANCED_PASSES) passes[field] = booleanOrNull(source[column]);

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
		colorMode: row.color_mode === 'color' || row.color_mode === 'gray' ? row.color_mode : null,
		optimize: booleanOrNull(row.optimize),
		passes: normalizePasses(row.optimize_passes),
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

/** The patch body: exactly the three `pdf_settings` columns the panel owns (S33/S35). */
function advancedSettingsBody(settings: AdvancedSettings): {
	color_mode: AdvancedColorMode;
	optimize: boolean;
	optimize_passes: Record<string, boolean>;
} {
	const optimize_passes: Record<string, boolean> = {};

	for (const [field, column] of ADVANCED_PASSES) optimize_passes[column] = settings.passes[field];

	return { color_mode: settings.colorMode, optimize: settings.optimize, optimize_passes };
}

/** Writes the three advanced settings columns to the singleton row (S35). */
export async function saveAdvancedSettings(api: CollectionApiClient, settings: AdvancedSettings): Promise<true> {
	if (typeof api.patch !== 'function') throw new AdvancedSettingsError(null, null);

	try {
		await api.patch('/items/pdf_settings', advancedSettingsBody(settings));
	} catch (cause) {
		throw new AdvancedSettingsError(apiFailureStatus(cause), await extractApiErrorMessage(cause));
	}

	return true;
}

/** The form's starting values, i.e. what the engine applies when the row is empty (S33/S35). */
export function advancedSettingsForm(state: AdvancedSettingsState | null): AdvancedSettings {
	return {
		colorMode: state?.colorMode ?? 'color',
		optimize: state?.optimize ?? true,
		passes: {
			objectStreams: state?.passes.objectStreams ?? true,
			dedup: state?.passes.dedup ?? true,
			recompressImages: state?.passes.recompressImages ?? true,
			compressStreams: state?.passes.compressStreams ?? true,
			subsetFonts: state?.passes.subsetFonts ?? true,
		},
	};
}

/** Whether the form differs from what the row already holds (S35). */
export function advancedSettingsDirty(baseline: AdvancedSettings, form: AdvancedSettings): boolean {
	if (baseline.colorMode !== form.colorMode || baseline.optimize !== form.optimize) return true;

	return ADVANCED_PASSES.some(([field]) => baseline.passes[field] !== form.passes[field]);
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

/**
 * The advanced panel copy, kept beside the component until it is hoisted into the
 * bundle catalog. Both locales are pinned here so a hoist moves the whole pair.
 */
export const ADVANCED_COPY = {
	'layout.pdf.advanced.title': { 'en-US': 'Advanced', 'es-MX': 'Avanzado' },
	'layout.pdf.advanced.loading': {
		'en-US': 'Loading generation settings…',
		'es-MX': 'Cargando la configuración de generación…',
	},
	'layout.pdf.advanced.unavailable': {
		'en-US': 'The generation settings are not available. Check read access to pdf_settings or create its row.',
		'es-MX': 'La configuración de generación no está disponible. Revisa el permiso de lectura en pdf_settings o crea su fila.',
	},
	'layout.pdf.advanced.color_mode': { 'en-US': 'Color mode', 'es-MX': 'Modo de color' },
	'layout.pdf.advanced.color': { 'en-US': 'Color', 'es-MX': 'Color' },
	'layout.pdf.advanced.gray': { 'en-US': 'Black and white', 'es-MX': 'Blanco y negro' },
	'layout.pdf.advanced.color_hint': {
		'en-US': 'Black and white converts every color of the PDF to grayscale.',
		'es-MX': 'Blanco y negro convierte todos los colores del PDF a escala de grises.',
	},
	'layout.pdf.advanced.optimize': { 'en-US': 'Optimize the PDF', 'es-MX': 'Optimizar el PDF' },
	'layout.pdf.advanced.optimize_hint': {
		'en-US': 'Optimization is lossless: the file shrinks without a quality setting.',
		'es-MX': 'La optimización no pierde calidad: el archivo baja de tamaño sin ajustar la calidad.',
	},
	'layout.pdf.advanced.passes': { 'en-US': 'Optimization passes', 'es-MX': 'Pasadas de optimización' },
	'layout.pdf.advanced.pass_object_streams': { 'en-US': 'Object streams', 'es-MX': 'Flujos de objetos' },
	'layout.pdf.advanced.pass_dedup': { 'en-US': 'Remove duplicate objects', 'es-MX': 'Quitar objetos duplicados' },
	'layout.pdf.advanced.pass_recompress_images': { 'en-US': 'Recompress images', 'es-MX': 'Recomprimir imágenes' },
	'layout.pdf.advanced.pass_compress_streams': { 'en-US': 'Compress streams', 'es-MX': 'Comprimir flujos' },
	'layout.pdf.advanced.pass_subset_fonts': { 'en-US': 'Subset fonts', 'es-MX': 'Subconjunto de fuentes' },
	'layout.pdf.advanced.save': { 'en-US': 'Save', 'es-MX': 'Guardar' },
	'layout.pdf.advanced.saved': {
		'en-US': 'Generation settings saved.',
		'es-MX': 'Configuración de generación guardada.',
	},
	'layout.pdf.advanced.save_failed': {
		'en-US': 'PDF Studio could not save the generation settings. Check write access to pdf_settings, then try again.',
		'es-MX': 'PDF Studio no pudo guardar la configuración de generación. Revisa el permiso de escritura en pdf_settings y vuelve a intentarlo.',
	},
} as const;

export type AdvancedCopyKey = keyof typeof ADVANCED_COPY;

/** One advanced-panel message in the resolved locale, falling back to English. */
export function advancedCopy(locale: unknown, key: AdvancedCopyKey): string {
	const pair = ADVANCED_COPY[key];

	return resolveLocale(locale) === 'es-MX' ? pair['es-MX'] : pair['en-US'];
}
