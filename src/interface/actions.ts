import { resolveLocale } from '../shared/i18n/index.ts';
import type { Locale } from '../shared/i18n/index.ts';

export type TemplateChoice = { id: string };

export function isReadyForRecordActions(collection: string, primaryKey: string | number | null | undefined): boolean {
	return collection !== '' && primaryKey !== null && primaryKey !== undefined && String(primaryKey) !== '' && String(primaryKey) !== '+';
}

export function chooseTemplate(rows: readonly { id: string | number }[]): TemplateChoice | null {
	if (rows.length !== 1) return null;

	return { id: String(rows[0]!.id) };
}

export function endpointUrl(basePath: string, action: 'preview' | 'document', collection: string, id: string, templateId?: string): string {
	const base = basePath.replace(/\/$/, '');
	const path = `${base}/pdf-studio/${action}/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`;

	return templateId ? `${path}?template=${encodeURIComponent(templateId)}` : path;
}

export function selectedTemplateId(rows: readonly { id: string | number }[], selectedId: string | number): string | null {
	const normalizedId = String(selectedId);

	return rows.some((row) => String(row.id) === normalizedId) ? normalizedId : null;
}

export async function fetchAllTemplatePages<T>(
	fetchPage: (offset: number, limit: number) => Promise<{ data: readonly T[]; totalCount?: number | null }>,
	pageSize = 100,
	maxPages = 100,
): Promise<T[]> {
	const rows: T[] = [];
	let offset = 0;

	for (let page = 0; page < maxPages; page++) {
		const result = await fetchPage(offset, pageSize);
		if (!Array.isArray(result.data)) throw new Error('The readable PDF templates could not be listed.');
		rows.push(...result.data);
		offset += result.data.length;
		const total = result.totalCount;
		const hasTotal = typeof total === 'number' && Number.isFinite(total) && total >= 0;

		if (hasTotal && offset >= total) return rows;
		if (!hasTotal && result.data.length < pageSize) return rows;
		if (result.data.length === 0) throw new Error('The readable PDF templates could not be listed completely.');
	}

	throw new Error('The readable PDF templates could not be listed completely.');
}

export function safePreviewDocument(html: string): string {
	const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`;

	return /<head(?:\s[^>]*)?>/i.test(html)
		? html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${policy}`)
		: `<!doctype html><html><head>${policy}</head><body>${html}</body></html>`;
}

export function suggestedFilename(disposition: string | null): string {
	if (!disposition) return 'document.pdf';

	const extended = disposition.match(/filename\*\s*=\s*([^;]+)/i)?.[1]?.trim();
	let name: string | undefined;

	if (extended) {
		const encoded = extended.replace(/^"|"$/g, '').match(/^UTF-8'[^']*'(.*)$/i)?.[1];
		if (encoded) {
			try { name = decodeURIComponent(encoded); } catch { name = undefined; }
		}
	}

	if (!name) name = disposition.match(/filename\s*=\s*"?([^";]+)"?/i)?.[1]?.trim();
	if (!name || /[\\/\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..') return 'document.pdf';

	return name;
}

export type ItemAction = 'preview' | 'download' | 'regenerate';
export type TemplateRow = { id: string | number; collection: string };
export type ApiResponse = { data: unknown; headers?: Record<string, string> };
export type ApiClient = {
	get(url: string, config?: Record<string, unknown>): Promise<ApiResponse>;
	/** Absent on a client that cannot persist field options; absence is never an error. */
	patch?(url: string, body: unknown): Promise<unknown>;
};

export class ItemActionError extends Error {
	readonly reason: 'unsaved' | 'no-templates' | 'template-list' | 'template-list-incomplete' | 'action-failed';
	/** The HTTP status the endpoint answered, when the client exposed one. */
	readonly status: number | null;

	constructor(reason: 'unsaved' | 'no-templates' | 'template-list' | 'template-list-incomplete' | 'action-failed', status: number | null = null) {
		super(reason);
		this.reason = reason;
		this.status = status;
	}
}

/**
 * The advisory shown when the document or preview route answers 404 (S15).
 *
 * A 404 on a route this bundle serves means the route is not there, which on a real
 * upgrade happens when a cached app extension still calls the previous routes. The
 * text therefore says what the operator can do — hard-refresh Studio — and never
 * blames the instance: nothing in the message claims the server is broken.
 */
export const VERSION_MISMATCH_ADVISORY =
	'This Studio session may still be running a cached app extension after a PDF Studio update. Hard-refresh Studio (Ctrl+Shift+R, or Cmd+Shift+R on macOS) and try again.';

export function versionMismatchAdvisory(status: unknown): string | null {
	return status === 404 ? VERSION_MISMATCH_ADVISORY : null;
}

/** The HTTP status of a failed API call, when the client exposed one. */
function failureStatus(error: unknown): number | null {
	const candidate = error as { response?: { status?: unknown }; status?: unknown } | null | undefined;
	const status = candidate?.response?.status ?? candidate?.status;

	return typeof status === 'number' ? status : null;
}

/** A field-options object, whatever the host handed over. */
function fieldOptions(options: unknown): Record<string, unknown> {
	const candidate = options as Record<string, unknown> | null | undefined;

	return candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : {};
}

function textValue(value: unknown): string | null {
	const text = typeof value === 'string' ? value.trim() : '';

	return text === '' ? null : text;
}

/** The default file field the Flow links a generated PDF into (S1, S15). */
export const DEFAULT_LINKED_FILE_FIELD = 'pdf_file';

/**
 * The record field holding the linked PDF (S15).
 *
 * Read from the field options the operator saved; an absent or blank value means the
 * documented default, never an unset state the component has to guard against.
 */
export function linkedFileField(options: unknown): string {
	const configured = textValue(fieldOptions(options)['linked_file_field']);

	return configured ?? DEFAULT_LINKED_FILE_FIELD;
}

/** One payload value, read only when the field name itself is configured. */
function itemValue(item: unknown, fieldName: string): unknown {
	if (fieldName === '') return undefined;

	const payload = item as Record<string, unknown> | null | undefined;
	if (payload === null || typeof payload !== 'object') return undefined;

	return payload[fieldName];
}

function fileRecord(value: unknown): Record<string, unknown> | null {
	const record = value as Record<string, unknown> | null | undefined;

	return record !== null && typeof record === 'object' && !Array.isArray(record) ? record : null;
}

/**
 * The linked file id the item payload already carries (S15).
 *
 * The payload holds either the id (a plain field value) or the expanded file record.
 * Both shapes are read from what the interface received; no request is made to
 * resolve a file, so nothing here can fail on a permission it does not have.
 */
export function linkedFileId(item: unknown, fieldName: string): string | null {
	const value = itemValue(item, fieldName);

	if (typeof value === 'string') return textValue(value);

	const record = fileRecord(value);

	return record === null ? null : textValue(record['id']);
}

export type LinkedPdfFile = { id: string; title: string | null; modifiedOn: string | null };

/**
 * The linked file's metadata, as the item payload carries it (S15).
 *
 * `null` is the silent, expected answer: an unexpanded id, an absent field or a field
 * this requester cannot read all mean "show nothing", never an error and never an
 * extra permission request.
 */
export function linkedFileMetadata(item: unknown, fieldName: string): LinkedPdfFile | null {
	const record = fileRecord(itemValue(item, fieldName));
	if (record === null) return null;

	const id = linkedFileId(item, fieldName);
	if (id === null) return null;

	return {
		id,
		title: textValue(record['title']) ?? textValue(record['filename_download']) ?? textValue(record['filename']),
		modifiedOn: textValue(record['modified_on']) ?? textValue(record['uploaded_on']),
	};
}

/** A date rendered for the resolved locale, or `null` when it is not a date at all. */
function displayDate(value: string, locale: Locale): string | null {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return null;

	try {
		return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
	} catch {
		return null;
	}
}

/**
 * The one line rendered beside the actions: title and last-modified date (S15).
 *
 * A missing title or an unusable date is simply left out; when nothing at all can be
 * shown the answer is `null`, so the component renders nothing instead of an empty
 * placeholder.
 */
export function linkedFileLabel(file: LinkedPdfFile | null, locale?: unknown): string | null {
	if (file === null) return null;

	const resolved = resolveLocale(locale);
	const modified = file.modifiedOn === null ? null : displayDate(file.modifiedOn, resolved);
	const parts = [file.title, modified].filter((part): part is string => part !== null && part !== '');

	return parts.length === 0 ? null : parts.join(' · ');
}

/** The default template an operator saved into the field options (S15). */
export function defaultTemplateFromOptions(options: unknown): string | null {
	const value = fieldOptions(options)['default_template'];

	if (typeof value === 'number' && Number.isFinite(value)) return String(value);

	return textValue(value);
}

/**
 * The selection the picker opens with (S15).
 *
 * A saved default is used only while it is still one of the readable templates; a
 * deleted or unreadable template falls back to the explicit empty choice, so a
 * document is never rendered from an invisible selection.
 */
export function initialTemplateSelection(
	rows: readonly { id: string | number }[],
	defaultTemplate: string | number | null | undefined,
): string {
	return selectedTemplateId(rows, defaultTemplate ?? '') ?? '';
}

/**
 * Whether this render may persist the default: any field with a name (S15).
 *
 * The alias field is `["alias","no-data"]`, so the host reports `disabled` for editing the
 * field *value* in the form. Persisting the default writes the field *configuration*
 * (`meta.options`), never item data, so the value-editing state does not gate it. Only the
 * field name matters: it is the last segment of the `PATCH /fields/:collection/:field` URL.
 */
export function canPersistDefaultTemplate(context: { fieldName?: unknown }): boolean {
	return textValue(context.fieldName) !== null;
}

/** The field-options body that stores one template as the field's default (S15). */
export function fieldOptionsPatch(options: unknown, templateId: string | number): { meta: { options: Record<string, unknown> } } {
	return { meta: { options: { ...fieldOptions(options), default_template: String(templateId) } } };
}

/**
 * Saves the chosen template as the field's default (S15).
 *
 * The write is the host's own field-options path — `PATCH /fields/:collection/:field`
 * with a `meta.options` body — so the default travels with the field configuration the
 * rest of the Data Model reads. It is best effort by design: a reader-only role, or a
 * host that refuses the write, gets `false` and an interface that keeps working. It
 * never throws and never blocks the action the operator asked for.
 */
export async function persistDefaultTemplate(
	api: ApiClient,
	request: { collection: string; fieldName: string; options: unknown; templateId: string | number },
): Promise<boolean> {
	if (typeof api.patch !== 'function') return false;

	try {
		await api.patch(
			`/fields/${encodeURIComponent(request.collection)}/${encodeURIComponent(request.fieldName)}`,
			fieldOptionsPatch(request.options, request.templateId),
		);

		return true;
	} catch {
		return false;
	}
}

/** Whether the item already carries the linked PDF a Regenerate would refresh (S15). */
export function canRegenerate(item: unknown, fieldName: string): boolean {
	return linkedFileId(item, fieldName) !== null;
}

export async function requestItemDocument(
	api: ApiClient,
	request: {
		collection: string;
		id: string;
		action: ItemAction;
		selectedTemplate: string | number;
		/** The field-level default, used only while it is still readable (S15). */
		defaultTemplate?: string | number | null;
	},
): Promise<{ choices: TemplateRow[]; requiresChoice: boolean; templateId?: string; response?: ApiResponse }> {
	if (!request.id || request.id === '+') throw new ItemActionError('unsaved');

	let choices: TemplateRow[];

	try {
		choices = await fetchAllTemplatePages(async (offset, limit) => {
			const response = await api.get('/items/pdf_templates', { params: {
				filter: { collection: { _eq: request.collection } },
				fields: ['id', 'collection'], limit, offset, meta: 'filter_count',
			} });
			const result = response.data as { data?: unknown; meta?: { filter_count?: number | null } };
			if (!Array.isArray(result?.data)) throw new Error('The readable PDF templates could not be listed.');

			return {
				data: result.data.filter((row: TemplateRow) => row.collection === request.collection),
				totalCount: result?.meta?.filter_count,
			};
		}, 100, 100);
	} catch (error) {
		throw new ItemActionError(error instanceof Error && error.message.includes('completely') ? 'template-list-incomplete' : 'template-list');
	}

	if (choices.length === 0) throw new ItemActionError('no-templates');

	const automatic = chooseTemplate(choices);
	const selected = selectedTemplateId(choices, request.selectedTemplate)
		?? selectedTemplateId(choices, request.defaultTemplate ?? '');

	if (!automatic && !selected) return { choices, requiresChoice: true };

	const templateId = automatic?.id ?? selected!;

	try {
		const url = endpointUrl('', request.action === 'preview' ? 'preview' : 'document', request.collection, request.id, templateId);
		const response = await api.get(url, { responseType: request.action === 'preview' ? 'text' : 'blob' });

		return { choices, requiresChoice: false, templateId, response };
	} catch (error) {
		throw new ItemActionError('action-failed', failureStatus(error));
	}
}
