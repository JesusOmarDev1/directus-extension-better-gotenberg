import { defineInterface } from '@directus/extensions-sdk';
import '../styles/globals.css';
import InterfaceComponent from './interface.vue';
import { resolveLocale, t } from '../shared/i18n/index.ts';

/**
 * The language the Studio page is currently showing.
 *
 * The host translates extension definitions once with vue-i18n at startup, before
 * its database translations arrive; custom `$t:` keys therefore show as bare keys.
 * The metadata getters below resolve our bundle catalog instead, so they follow the
 * document language every time Directus re-reads the definition.
 */
function activeLocale(): string {
	const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
	const browserLanguage = typeof navigator === 'undefined' ? null : navigator.language;

	return resolveLocale(documentLanguage || browserLanguage);
}

export default defineInterface({
	id: 'pdf-studio-actions',
	icon: 'picture_as_pdf',
	component: InterfaceComponent,
	get name(): string {
		return t(activeLocale(), 'interface.metadata.name');
	},
	get description(): string {
		return t(activeLocale(), 'interface.metadata.description');
	},
	/**
	 * No field options (S3).
	 *
	 * The template comes from the collection configuration, never from this field, so
	 * the interface declares no option and never writes field configuration. The SDK
	 * requires `options`, so it is declared as an empty list.
	 */
	options: [],
	types: ['alias'],
	localTypes: ['presentation'],
	group: 'presentation',
});
