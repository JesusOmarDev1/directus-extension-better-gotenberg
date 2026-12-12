import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_LOCALE, enUS, esMX, resolveLocale, SUPPORTED_LOCALES, t } from '../../src/shared/i18n/index.ts';

/**
 * S11: the bundle-owned message catalog.
 *
 * The catalog is the reason an API-side diagnostic can follow the requester's locale:
 * the Directus app shares vue-i18n with app extensions, but the API process has no
 * extension-owned translation loading, so these messages travel with the bundle.
 */

test('S11: the bundle ships exactly es-MX and en-US, with en-US as the fallback', () => {
	assert.deepEqual(SUPPORTED_LOCALES, ['en-US', 'es-MX']);
	assert.equal(DEFAULT_LOCALE, 'en-US');
	assert.deepEqual(Object.keys(enUS).sort(), Object.keys(esMX).sort(), 'both locales carry every key');
});

test('S11: resolveLocale accepts a supported locale in any case and falls back for anything else', () => {
	assert.equal(resolveLocale('en-US'), 'en-US');
	assert.equal(resolveLocale('es-MX'), 'es-MX');
	assert.equal(resolveLocale(' es-mx '), 'es-MX');
	assert.equal(resolveLocale('es_mx'), 'es-MX');

	for (const unsupported of [null, undefined, '', '   ', 'fr-FR', 'es-ES', 'en', 7, {}, ['es-MX']]) {
		assert.equal(resolveLocale(unsupported), 'en-US', String(unsupported));
	}
});

test('S11: t renders the requested locale and interpolates named parameters', () => {
	const english = t('en-US', 'batch.too.large', { selected: 3, maximum: 2 });
	const spanish = t('es-MX', 'batch.too.large', { selected: 3, maximum: 2 });

	assert.match(english, /selected 3 records/);
	assert.match(english, /allows 2/);
	assert.match(spanish, /3 registros/);
	assert.match(spanish, /permite 2/);
	assert.doesNotMatch(spanish, /selected/, 'the Spanish message is not the English one');
	assert.notEqual(english, spanish, 'the same key renders differently per locale');
});

test('S11: an unknown locale renders the English message, and an unknown parameter is left visible', () => {
	assert.equal(t('fr-FR', 'no.records'), t('en-US', 'no.records'));
	assert.equal(t(null, 'no.records'), t('en-US', 'no.records'));

	const visible = t('en-US', 'theme.unavailable.unreadable', {});

	assert.match(visible, /\{id\}/, 'a missing parameter stays visible instead of printing undefined');
	assert.doesNotMatch(visible, /undefined/);
});
