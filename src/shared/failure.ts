import { apiFailureStatus, extractApiErrorBody } from './http/errors.ts';
import { t, type MessageKey } from './i18n/index.ts';

/**
 * What a failed generation offers next (S24), shared by the preview dialog and the sidebar.
 *
 * Everything here is pure: the endpoint's code decides the wording and the actions, the
 * host user store decides the audience, and the only outside address ever offered is the
 * one an administrator configured in `directus_settings.report_error_url`.
 */
export type ApiFailure = {
	code: string | null;
	status: number | null;
	message: string | null;
	/** The unreadable ids, all of them sent by this request; empty for every other failure. */
	records: string[];
	/** When the failure was received, for the copied details. */
	at: string;
};

export async function readApiFailure(cause: unknown): Promise<ApiFailure> {
	const first = await extractApiErrorBody(cause);
	const extensions = (first?.extensions ?? {}) as { code?: unknown; records?: unknown };

	return {
		code: typeof extensions.code === 'string' ? extensions.code : null,
		status: apiFailureStatus(cause),
		message: typeof first?.message === 'string' && first.message.trim() !== '' ? first.message.trim() : null,
		records: Array.isArray(extensions.records) ? extensions.records.filter((id): id is string => typeof id === 'string') : [],
		at: new Date().toISOString(),
	};
}

type Kind = 'configuration' | 'timeout' | 'engine' | 'busy' | 'template' | 'access' | 'other';
type Target = 'collection' | 'template' | 'settings' | 'policies';

const BY_CODE: Record<string, { kind: Kind; target?: Target }> = {
	PDF_STUDIO_INVALID_CONFIGURATION: { kind: 'configuration', target: 'collection' },
	PDF_STUDIO_SETTINGS_INVALID: { kind: 'configuration', target: 'settings' },
	PDF_STUDIO_ENGINE_TIMEOUT: { kind: 'timeout', target: 'settings' },
	PDF_STUDIO_ENGINE_FAILED: { kind: 'engine', target: 'settings' },
	PDF_STUDIO_ENGINE_BUSY: { kind: 'busy' },
	PDF_STUDIO_TEMPLATE_INVALID: { kind: 'template', target: 'template' },
	PDF_STUDIO_TEMPLATE_SYNTAX: { kind: 'template', target: 'template' },
	PDF_STUDIO_TEMPLATE_VALUE: { kind: 'template', target: 'template' },
	PDF_STUDIO_FIELD_UNAVAILABLE: { kind: 'template', target: 'template' },
	PDF_STUDIO_THEME_UNAVAILABLE: { kind: 'template', target: 'template' },
	PDF_STUDIO_REMOTE_RESOURCE: { kind: 'template', target: 'template' },
	PDF_STUDIO_ASSET_MISSING: { kind: 'template', target: 'template' },
	PDF_STUDIO_ASSET_INVALID: { kind: 'template', target: 'template' },
	PDF_STUDIO_RECORD_UNREADABLE: { kind: 'access', target: 'policies' },
};

const LINK_LABELS: Record<Target, MessageKey> = {
	collection: 'failure.configure_collection',
	template: 'failure.open_template',
	settings: 'failure.open_settings',
	policies: 'failure.open_policies',
};

export type FailurePlan = {
	titleKey: MessageKey;
	textKey: MessageKey;
	retry: boolean;
	links: { label: MessageKey; to: string }[];
	/** The selection without the unreadable records; empty when that is not a next step. */
	remaining: string[];
};

export function collectionConfigurationPath(collection: string): string {
	return `/settings/data-model/${encodeURIComponent(collection)}`;
}

export function failurePlan(input: {
	failure: ApiFailure;
	admin: boolean;
	collection: string;
	templateId: unknown;
	selected: readonly string[];
}): FailurePlan {
	const { kind, target } = BY_CODE[input.failure.code ?? ''] ?? { kind: 'other' as Kind, target: undefined };
	const template = String(input.templateId ?? '');
	const paths: Record<Target, string | null> = {
		collection: collectionConfigurationPath(input.collection),
		template: template === '' ? null : `/content/pdf_templates/${encodeURIComponent(template)}`,
		settings: '/content/pdf_settings',
		policies: '/settings/policies',
	};
	const path = input.admin && target ? paths[target] : null;
	const rest = input.selected.filter((id) => !input.failure.records.includes(id));

	return {
		titleKey: `failure.${kind}.title`,
		textKey: `failure.${kind}.${input.admin ? 'admin' : 'staff'}`,
		// The same selection meets the same batch limit again (S25).
		retry: input.failure.code !== 'PDF_STUDIO_BATCH_TOO_LARGE' && (kind === 'timeout' || kind === 'engine' || kind === 'busy' || kind === 'other'),
		links: path && target ? [{ label: LINK_LABELS[target], to: path }] : [],
		remaining: kind === 'access' && rest.length < input.selected.length ? rest : [],
	};
}

/**
 * The codes whose message is safe to hand on. The others may quote a setting value, an
 * engine or renderer text, or a server path, so their message stays out of the copy.
 */
const COPYABLE_MESSAGES = new Set([
	'PDF_STUDIO_RECORD_UNREADABLE',
	'PDF_STUDIO_THEME_UNAVAILABLE',
	'PDF_STUDIO_TEMPLATE_INVALID',
	'PDF_STUDIO_BATCH_TOO_LARGE',
	'PDF_STUDIO_ENGINE_TIMEOUT',
	'PDF_STUDIO_ENGINE_BUSY',
	'PDF_STUDIO_REQUEST_INVALID',
	'PDF_STUDIO_INTERNAL_ERROR',
]);

export function failureReport(input: {
	locale: string;
	failure: ApiFailure;
	collection: string;
	ids: readonly string[];
	/** The Studio path only: a query string may carry an access token. */
	page: string;
}): string {
	const { failure, locale } = input;
	const code = failure.code ?? '';
	const trace = failure.message?.match(/\(trace id: ([\w.:-]+)\)/)?.[1];
	const records = failure.records.length > 0 ? failure.records : input.ids;

	return [
		`PDF Studio${code ? ` · ${code}` : ''}${failure.status === null ? '' : ` (${failure.status})`}`,
		COPYABLE_MESSAGES.has(code) ? failure.message : null,
		trace ? `${t(locale, 'failure.report.trace')}: ${trace}` : null,
		`${t(locale, 'failure.report.collection')}: ${input.collection}`,
		`${t(locale, 'failure.report.records')}: ${records.join(', ')}`,
		`${t(locale, 'failure.report.date')}: ${failure.at}`,
		`${t(locale, 'failure.report.page')}: ${input.page}`,
	].filter(Boolean).join('\n');
}

/** The host stores this block reads; both are loaded with the signed-in user's permissions. */
export type FailureStores = {
	useUserStore?: () => { isAdmin?: boolean };
	useSettingsStore?: () => { settings?: { report_error_url?: unknown } | null };
};

export function isAdminUser(stores: FailureStores): boolean {
	return stores.useUserStore?.().isAdmin === true;
}

/** `directus_settings.report_error_url` when it is a link a browser may safely open. */
export function reportUrl(stores: FailureStores): string | null {
	const value = stores.useSettingsStore?.().settings?.report_error_url;

	if (typeof value !== 'string') return null;

	const url = value.trim();

	return /^(https?:\/\/|mailto:)\S+$/i.test(url) ? url : null;
}
