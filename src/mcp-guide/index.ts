import { defineInterface } from '@directus/extensions-sdk';
import InterfaceComponent from './guide.vue';
import { resolveLocale, t } from '../shared/i18n/index.ts';

/** The language the Studio page is showing; see `src/interface/index.ts` for why. */
function activeLocale(): string {
	const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
	const browserLanguage = typeof navigator === 'undefined' ? null : navigator.language;

	return resolveLocale(documentLanguage || browserLanguage);
}

export default defineInterface({
	id: 'pdf-studio-mcp-guide',
	icon: 'smart_toy',
	component: InterfaceComponent,
	get name(): string {
		return t(activeLocale(), 'mcp_guide.metadata.name');
	},
	get description(): string {
		return t(activeLocale(), 'mcp_guide.metadata.description');
	},
	options: [],
	types: ['alias'],
	localTypes: ['presentation'],
	group: 'presentation',
});
