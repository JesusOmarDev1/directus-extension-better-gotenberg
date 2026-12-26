import { DEFAULT_LOCALE, SUPPORTED_LOCALES, resolveLocale, t, wording } from './translate.ts';
import { enUS, esMX } from './messages.ts';
import type { MessageKey } from './messages.ts';
import type { Locale, MessageParams } from './translate.ts';

/**
 * The bundle's translation surface (S11).
 *
 * `t(locale, key, params?)` is the only function callers need: it resolves the locale,
 * falls back to `en-US` for anything unknown, and interpolates `{name}` parameters.
 * The two catalogs are exported beside it so a test can assert the locales stay in
 * step without duplicating the messages.
 */

export { DEFAULT_LOCALE, SUPPORTED_LOCALES, enUS, esMX, resolveLocale, t, wording };
export type { Locale, MessageKey, MessageParams };
