import { resolveLocale, t } from '../shared/i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from '../shared/http/errors.ts';

/** The Directus app notifications store surface this bundle's toasts use (S42). */
export type NotificationsStore = {
	add(notification: { title: string; text?: string; type?: string; dialog?: boolean; alwaysShowText?: boolean }): unknown;
};

/**
 * The stores object `useStores()` injects: factories, not instances (verified against
 * the live 12.2.0 host), so the toast calls the factory and keeps the add call best
 * effort (S42).
 */
export type StoresLike = { useNotificationsStore?: () => NotificationsStore };

/** A best-effort toast: the host without the store or an incompatible shape stays silent. */
export function notifyToast(stores: StoresLike | null | undefined, title: string, text: string, type: 'success' | 'error' | 'warning'): void {
	try {
		const factory = stores?.useNotificationsStore;

		if (typeof factory !== 'function') return;

		const store = factory();

		if (typeof store?.add !== 'function') return;

		store.add({ title, text, type, alwaysShowText: true });
	} catch {
		// A host without the toast store keeps the inline status text as the only feedback.
	}
}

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

export type ItemAction = 'preview' | 'download';
export type TemplateRow = { id: string | number; name?: string | null; collection: string };
export type ApiResponse = { data: unknown; headers?: Record<string, string> };
export type ApiClient = {
	get(url: string, config?: Record<string, unknown>): Promise<ApiResponse>;
	/** Absent on a client that cannot persist field options; absence is never an error. */
	patch?(url: string, body: unknown): Promise<unknown>;
};

/** The selector label: the template name when non-empty, else the localized `Template {id}`. */
export function templateOptionLabel(row: Pick<TemplateRow, 'id' | 'name'>, locale?: unknown): string {
	const name = typeof row.name === 'string' ? row.name.trim() : '';

	return name !== '' ? name : t(locale, 'interface.template_option', { id: row.id });
}

export type TemplateListClient = Pick<ApiClient, 'get'>;

function isTemplateRow(value: unknown): value is TemplateRow {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;

	const row = value as Record<string, unknown>;

	return (typeof row.id === 'string' || typeof row.id === 'number') && typeof row.collection === 'string';
}

/** Fetches the readable templates for one collection, paginated and filtered client-side (S21/S30). */
export async function fetchTemplatesForCollection(api: TemplateListClient, collection: string): Promise<TemplateRow[]> {
	return fetchAllTemplatePages(async (offset, limit) => {
		const response = await api.get('/items/pdf_templates', { params: {
			filter: { collection: { _eq: collection } },
			fields: ['id', 'name', 'collection'], limit, offset, meta: 'filter_count',
		} });
		const result = response.data as { data?: unknown; meta?: { filter_count?: number | null } };
		if (!Array.isArray(result?.data)) throw new Error('The readable PDF templates could not be listed.');

		const rows = result.data
			.filter((row): row is TemplateRow => isTemplateRow(row) && row.collection === collection)
			.map((row) => ({ id: row.id, name: typeof row.name === 'string' ? row.name : null, collection: row.collection }));

		return { data: rows, totalCount: result?.meta?.filter_count };
	}, 100, 100);
}

export class ItemActionError extends Error {
	readonly reason: 'unsaved' | 'no-templates' | 'template-list' | 'template-list-incomplete' | 'action-failed';
	/** The HTTP status the endpoint answered, when the client exposed one. */
	readonly status: number | null;
	/** The localized endpoint message, when the failure carried a JSON error body. */
	readonly serverMessage: string | null;

	constructor(
		reason: 'unsaved' | 'no-templates' | 'template-list' | 'template-list-incomplete' | 'action-failed',
		status: number | null = null,
		serverMessage: string | null = null,
	) {
		super(reason);
		this.reason = reason;
		this.status = status;
		this.serverMessage = serverMessage;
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

/** A field-options object, whatever the host handed over. */
function fieldOptions(options: unknown): Record<string, unknown> {
	const candidate = options as Record<string, unknown> | null | undefined;

	return candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : {};
}

function textValue(value: unknown): string | null {
	const text = typeof value === 'string' ? value.trim() : '';

	return text === '' ? null : text;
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

export async function requestItemDocument(
	api: ApiClient,
	request: {
		collection: string;
		id: string;
		action: ItemAction;
		selectedTemplate: string | number;
		/** The field-level default, used only while it is still readable (S15). */
		defaultTemplate?: string | number | null;
		/** The resolved UI locale, sent as `Directus-Locale` (S22). */
		locale?: string | null;
	},
): Promise<{ choices: TemplateRow[]; requiresChoice: boolean; templateId?: string; response?: ApiResponse }> {
	if (!request.id || request.id === '+') throw new ItemActionError('unsaved');

	let choices: TemplateRow[];

	try {
		choices = await fetchTemplatesForCollection(api, request.collection);
	} catch (error) {
		const serverMessage = await extractApiErrorMessage(error);
		throw new ItemActionError(
			error instanceof Error && error.message.includes('completely') ? 'template-list-incomplete' : 'template-list',
			apiFailureStatus(error),
			serverMessage,
		);
	}

	if (choices.length === 0) throw new ItemActionError('no-templates');

	const automatic = chooseTemplate(choices);
	const selected = selectedTemplateId(choices, request.selectedTemplate)
		?? selectedTemplateId(choices, request.defaultTemplate ?? '');

	if (!automatic && !selected) return { choices, requiresChoice: true };

	const templateId = automatic?.id ?? selected!;
	const locale = resolveLocale(request.locale);

	try {
		const url = endpointUrl('', request.action === 'preview' ? 'preview' : 'document', request.collection, request.id, templateId);
		const response = await api.get(url, {
			responseType: request.action === 'preview' ? 'text' : 'blob',
			headers: { 'Directus-Locale': locale },
		});

		return { choices, requiresChoice: false, templateId, response };
	} catch (error) {
		throw new ItemActionError('action-failed', apiFailureStatus(error), await extractApiErrorMessage(error));
	}
}
