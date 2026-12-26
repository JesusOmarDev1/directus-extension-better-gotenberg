import { enUS, esMX } from './messages.ts';
import type { MessageKey } from './messages.ts';

/**
 * Locale resolution and message lookup (S11).
 *
 * Resolution is deliberately small and strict: the bundle supports exactly `es-MX` and
 * `en-US`, matched case-insensitively with `_` treated as `-` (so `es_mx` works), and
 * anything else — an absent value, `fr-FR`, a header carrying extra segments — falls
 * back to `en-US`. A fallback never throws: a requester asking in an unsupported
 * language still gets the English diagnostic instead of an error about the language.
 */

/** The fallback locale, used for an absent, unknown or untranslated locale. */
export const DEFAULT_LOCALE = 'en-US';

/** The locales this bundle ships. */
export const SUPPORTED_LOCALES = ['en-US', 'es-MX'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** Named message parameters, interpolated as `{name}`. */
export type MessageParams = Record<string, string | number>;

const CATALOGS: Record<Locale, Record<MessageKey, string>> = { 'en-US': enUS, 'es-MX': esMX };

/** A supported locale for any input; `en-US` when the input is not one of them. */
export function resolveLocale(value: unknown): Locale {
	if (typeof value !== 'string') return DEFAULT_LOCALE;

	const normalized = value.trim().toLowerCase().replace(/_/g, '-');

	if (normalized === '') return DEFAULT_LOCALE;

	for (const locale of SUPPORTED_LOCALES) {
		if (locale.toLowerCase() === normalized) return locale;
	}

	return DEFAULT_LOCALE;
}

/**
 * One message in the requester's locale.
 *
 * The English catalog defines every key, so a missing translation cannot produce an
 * empty message: it produces the English one. An unknown `{name}` is left untouched,
 * which makes a broken call site visible instead of silently dropping text.
 */
export function t(locale: unknown, key: MessageKey, params: MessageParams = {}): string {
	const catalog = CATALOGS[resolveLocale(locale)];
	const template = catalog[key] ?? CATALOGS[DEFAULT_LOCALE][key];

	return template.replace(/\{(\w+)\}/g, (match, name: string) => {
		const value = params[name];

		return value === undefined ? match : String(value);
	});
}

/** A message whose locale is chosen by whoever reads it. */
export function wording(key: MessageKey, params?: MessageParams): (locale?: string | null) => string {
	return (locale) => t(locale, key, params);
}
