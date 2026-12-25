<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, ref, watch } from 'vue';
import { t } from '../shared/i18n/index.ts';
import {
	fetchCollectionTemplates,
	fetchTemplateThemes,
	filterTemplates,
	normalizeTemplateValue,
	templateOptionLabel,
	templateOptions,
} from './selection.ts';
import FileTypeIcon from './file-type-icon.vue';
import type { CollectionTemplateRow, TemplateListClient } from './selection.ts';

/**
 * The collection-level template selector (S1).
 *
 * The field lives on `directus_collections`, so Studio renders it inside the collection's
 * settings form and the native Guardar button saves the chosen id with the rest of the
 * collection meta. This component never saves anything itself: it lists every readable
 * PDF Studio template in a drawer, each shown as a file (icon and name), and emits the
 * numeric id, or null when the assignment is cleared.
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

type CopyKey = Parameters<typeof t>[1];

function copy(key: CopyKey, params?: Record<string, string | number>): string {
	return t(locale.value, key, params);
}

const open = ref(false);
const query = ref('');
const draft = ref<number | null>(null);
const themes = ref(new Map<number, string>());

const matches = computed(() => filterTemplates(options.value, query.value));
/** A choice the search hides must not be saved. */
const usable = computed(() => matches.value.some((option) => option.value === draft.value));
const selectedLabel = computed(() => {
	const id = selected.value;
	if (id === null) return '';

	return templateOptionLabel(rows.value.find((row) => row.id === id) ?? { id, name: null }, locale.value);
});
function themeLabel(id: number): string {
	const name = themes.value.get(id);
	if (name === undefined) return '';

	return name === '' ? copy('interface.template_no_theme') : copy('interface.template_theme', { name });
}

function openPicker(): void {
	draft.value = selected.value;
	query.value = '';
	open.value = true;
}

function closePicker(): void {
	open.value = false;
}

function select(value: unknown): void {
	emit('input', normalizeTemplateValue(value));
}

function useDraft(): void {
	if (!usable.value) return;
	select(draft.value);
	closePicker();
}

async function load(collection: string): Promise<void> {
	open.value = false;
	rows.value = [];
	themes.value = new Map();
	failed.value = false;
	loading.value = false;

	if (collection === '') return;

	loading.value = true;

	try {
		const client = api as unknown as TemplateListClient;
		const list = await fetchCollectionTemplates(api as unknown as TemplateListClient);

		if (target.value !== collection) return;

		rows.value = list;
		void fetchTemplateThemes(client).then((names) => {
			if (target.value === collection) themes.value = names;
		});
	} catch {
		if (target.value === collection) failed.value = true;
	} finally {
		if (target.value === collection) loading.value = false;
	}
}

watch(target, (collection) => { void load(collection); }, { immediate: true });
</script>

<template>
	<div class="collection-template" :aria-busy="loading">
		<div class="chosen">
			<FileTypeIcon v-if="selected !== null" type="pdf" />
			<div class="chosen-name">
				<strong v-if="selected !== null">{{ selectedLabel }}</strong>
				<span v-if="selected !== null" class="collection-template-hint">{{ themeLabel(selected) }}</span>
			</div>
			<v-button secondary :disabled="disabled || loading || rows.length === 0" @click="openPicker">
				{{ copy(selected === null ? 'interface.choose_template' : 'interface.template_change') }}
			</v-button>
			<v-button v-if="selected !== null" secondary icon :disabled="disabled || loading" :aria-label="copy('interface.template_remove')" :title="copy('interface.template_remove')" @click="select(null)">
				<v-icon name="close" />
			</v-button>
		</div>
		<p v-if="loading" class="collection-template-hint" role="status">{{ copy('interface.loading_templates') }}</p>
		<p v-else-if="failed" class="collection-template-hint" role="alert">{{ copy('interface.list_failed') }}</p>
		<p v-else-if="target === ''" class="collection-template-hint">{{ copy('interface.save_first') }}</p>
		<p v-else-if="rows.length === 0" class="collection-template-hint">{{ copy('interface.no_templates') }}</p>

		<v-drawer :model-value="open" :title="copy('interface.choose_template')" icon="picture_as_pdf" @update:model-value="open = $event" @cancel="closePicker">
			<template #actions>
				<v-button :disabled="!usable" @click="useDraft">{{ copy('interface.picker_use') }}</v-button>
			</template>
			<div class="picker">
				<v-input v-model="query" type="search" :nullable="false" :placeholder="copy('interface.picker_search')" :aria-label="copy('interface.picker_search')">
					<template #prepend><v-icon name="search" /></template>
				</v-input>
				<v-info v-if="matches.length === 0" icon="search" :title="copy('interface.picker_no_results_title')" center>
					{{ copy('interface.picker_no_results', { query }) }}
					<template #append><v-button secondary @click="query = ''">{{ copy('interface.picker_clear_search') }}</v-button></template>
				</v-info>
				<div v-else class="cards" role="radiogroup" :aria-label="copy('interface.choose_template')">
					<label v-for="option in matches" :key="option.value" class="card" :class="{ picked: draft === option.value }">
						<input v-model="draft" type="radio" name="pdf-studio-template" :value="option.value">
						<span class="file">
							<FileTypeIcon type="pdf" />
							<span class="file-name">
								<strong>{{ option.text }}</strong>
								<small class="collection-template-hint">{{ themeLabel(option.value) }}</small>
							</span>
							<v-icon v-if="draft === option.value" class="check" name="check_circle" />
						</span>
					</label>
				</div>
				<p class="collection-template-hint">{{ copy('interface.picker_count', { count: matches.length }) }}</p>
			</div>
		</v-drawer>
	</div>
</template>

<style scoped>
.collection-template { display: flex; flex-direction: column; gap: 0.25rem; }
.collection-template-hint { margin: 0; color: var(--theme--foreground-subdued, #596579); font-size: 0.8125rem; }
.chosen { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
.chosen-name { display: flex; flex: 1; flex-direction: column; min-width: 8rem; }
.picker { display: flex; flex-direction: column; gap: 1rem; padding: var(--content-padding, 1rem); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: 0.75rem; }
.card { position: relative; cursor: pointer; }
.card input { position: absolute; opacity: 0; pointer-events: none; }
.file { display: flex; align-items: center; gap: 0.75rem; height: 100%; box-sizing: border-box; padding: 0.75rem; border: var(--theme--border-width, 2px) solid var(--theme--border-color-subdued, #e4eaf1); border-radius: var(--theme--border-radius, 6px); }
.file-name { display: flex; flex: 1; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
.card.picked .file { border-color: var(--theme--primary, #6644ff); }
.card input:focus-visible ~ .file { outline: 2px solid var(--theme--primary, #6644ff); outline-offset: 2px; }
.card .check { flex: none; --v-icon-color: var(--theme--primary, #6644ff); }
</style>
