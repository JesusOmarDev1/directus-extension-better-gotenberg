import { computed, ref, shallowRef } from 'vue';
import { resolveLocale, t } from './i18n/index.ts';
import type { ApiClient } from './http/download.ts';

/**
 * The language selector of the item dialog and the sidebar (S17). It is offered only when
 * the endpoint lists languages: any failure leaves it hidden and blocks nothing.
 */
export function useStudioLanguage(api: ApiClient, locale: string, collection: () => string, enabled: () => boolean) {
	/** The chosen code; empty is the template's own language. */
	const language = ref('');
	const languages = shallowRef<{ code: string; name: string | null }[]>([]);
	let loaded = false;
	let token = 0;

	const items = computed(() => languages.value.length === 0 ? [] : [
		{ text: t(locale, 'studio.language_template'), value: '' },
		...languages.value.map(({ code, name }) => ({ text: name ?? code, value: code })),
	]);

	function reset(): void {
		token += 1;
		loaded = false;
		language.value = '';
		languages.value = [];
	}

	async function load(): Promise<void> {
		if (loaded || !enabled()) return;

		const current = ++token;

		try {
			const response = await api.get(`/pdf-studio/languages/${encodeURIComponent(collection())}`, {
				headers: { 'Directus-Locale': resolveLocale(locale) },
			});
			const data = (response.data as { data?: unknown } | null)?.data;

			if (current !== token || !Array.isArray(data)) return;

			languages.value = data;
			loaded = true;
		} catch {
			// Preview and download work without a selector.
		}
	}

	return { language, items, load, reset };
}
