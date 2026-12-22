<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, ref, watch } from 'vue';
import { t } from '../shared/i18n/index.ts';
import {
	fetchCollectionTemplates,
	normalizeTemplateValue,
	templateOptions,
} from './selection.ts';
import type { CollectionTemplateRow, TemplateListClient } from './selection.ts';

/**
 * The collection-level template selector (S1).
 *
 * The field lives on `directus_collections`, so Studio renders it inside the collection's
 * settings form and the native Guardar button saves the chosen id with the rest of the
 * collection meta. This component never saves anything itself: it lists every readable
 * PDF Studio template and emits the numeric id, or null when the assignment is cleared.
 */
const props = defineProps<{
	value?: number | string | null;
	primaryKey?: string | number | null;
	disabled?: boolean;
}>();

const emit = defineEmits<{ input: [value: number | null] }>();

const api = useApi();
const rows = ref<readonly CollectionTemplateRow[]>([]);
const loading = ref(false);
const failed = ref(false);

/** The document language, so the labels follow the Studio the operator is using. */
const locale = computed(() => {
	const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
	const browserLanguage = typeof navigator === 'undefined' ? null : navigator.language;

	return documentLanguage || browserLanguage || '';
});

/**
 * The collection being configured.
 *
 * The form's primary key is the collection name; `+` marks a collection that does not
 * exist yet, and an unsaved collection has no configuration saved yet.
 */
const target = computed(() => {
	const key = props.primaryKey;
	if (key === null || key === undefined) return '';

	const name = String(key).trim();

	return name === '+' ? '' : name;
});

const selected = computed(() => normalizeTemplateValue(props.value));
const options = computed(() => templateOptions(rows.value, locale.value));

type CopyKey =
	| 'interface.loading_templates'
	| 'interface.choose_template'
	| 'interface.list_failed'
	| 'interface.no_templates'
	| 'interface.save_first';

function copy(key: CopyKey): string {
	return t(locale.value, key);
}

async function load(collection: string): Promise<void> {
	rows.value = [];
	failed.value = false;
	loading.value = false;

	if (collection === '') return;

	loading.value = true;

	try {
		const list = await fetchCollectionTemplates(api as unknown as TemplateListClient);

		if (target.value !== collection) return;

		rows.value = list;
	} catch {
		if (target.value === collection) failed.value = true;
	} finally {
		if (target.value === collection) loading.value = false;
	}
}

watch(target, (collection) => { void load(collection); }, { immediate: true });

function select(value: unknown): void {
	emit('input', normalizeTemplateValue(value));
}
</script>

<template>
	<div class="collection-template" :aria-busy="loading">
		<v-select
			:model-value="selected"
			:items="options"
			:disabled="disabled || loading"
			:placeholder="copy('interface.choose_template')"
			clearable
			@update:model-value="select"
		/>
		<p v-if="loading" class="collection-template-hint" role="status">{{ copy('interface.loading_templates') }}</p>
		<p v-else-if="failed" class="collection-template-hint" role="alert">{{ copy('interface.list_failed') }}</p>
		<p v-else-if="target === ''" class="collection-template-hint">{{ copy('interface.save_first') }}</p>
		<p v-else-if="rows.length === 0" class="collection-template-hint">{{ copy('interface.no_templates') }}</p>
	</div>
</template>

<style scoped>
.collection-template { display: flex; flex-direction: column; gap: 0.25rem; }
.collection-template-hint { margin: 0; color: var(--theme--foreground-subdued, #596579); font-size: 0.8125rem; }
</style>
