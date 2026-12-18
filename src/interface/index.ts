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
	 * The field option this interface reads and writes (S15, S21).
	 *
	 * `default_template` is the remembered template: the interface writes it here
	 * through the host's own field-options path when an operator picks a template
	 * while editing, and reads it back as the initial selection while that template
	 * is still readable.
	 */
	options: [
		{
			field: 'default_template',
			type: 'string',
			get name(): string {
				return t(activeLocale(), 'interface.metadata.option_default_template_name');
			},
			meta: {
				interface: 'input',
				width: 'half',
				options: {
					get placeholder(): string {
						return t(activeLocale(), 'interface.metadata.option_default_template_placeholder');
					},
				},
				get note(): string {
					return t(activeLocale(), 'interface.metadata.option_default_template_note');
				},
			},
		},
	],
	types: ['alias'],
	localTypes: ['presentation'],
	group: 'presentation',
});
