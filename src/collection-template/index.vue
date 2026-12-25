<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, onBeforeUnmount, ref, shallowReactive, watch } from 'vue';
import { t } from '../shared/i18n/index.ts';
import {
	fetchCollectionTemplates,
	fetchTemplateThemes,
	filterTemplates,
	normalizeTemplateValue,
	templateOptionLabel,
	templateOptions,
} from './selection.ts';
import { createThumbnailStore, pageZoom } from './thumbnails.ts';
import type { ThumbnailClient, ThumbnailState } from './thumbnails.ts';
import type { CollectionTemplateRow, TemplateListClient } from './selection.ts';

/**
 * The collection-level template selector (S1).
 *
 * The field lives on `directus_collections`, so Studio renders it inside the collection's
 * settings form and the native Guardar button saves the chosen id with the rest of the
 * collection meta. This component never saves anything itself: it lists every readable
 * PDF Studio template, in a drawer with approximate thumbnails (S31), and emits the
 * numeric id, or null when the assignment is cleared. Thumbnails are decoration: a
 * template is chosen by name whether or not its picture arrives.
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
const thumbnails = shallowReactive<Record<number, ThumbnailState>>({});
const store = createThumbnailStore(api as unknown as ThumbnailClient, URL, (id, state) => { thumbnails[id] = state; });

const matches = computed(() => filterTemplates(options.value, query.value));
const ids = computed(() => rows.value.map((row) => row.id));
const selectedLabel = computed(() => {
	const id = selected.value;
	if (id === null) return '';

	return templateOptionLabel(rows.value.find((row) => row.id === id) ?? { id, name: null }, locale.value);
});
const drawing = computed(() => ids.value.some((id) => thumbnails[id]?.status === 'loading'));
/** Every picture failed because the generator did not answer. */
const down = computed(() => {
	const asked = ids.value.filter((id) => thumbnails[id] !== undefined);

	return asked.length > 0 && asked.every((id) => thumbnails[id]?.status === 'down');
});

function themeLabel(id: number): string {
	const name = themes.value.get(id);
	if (name === undefined) return '';

	return name === '' ? copy('interface.template_no_theme') : copy('interface.template_theme', { name });
}

function placeholder(id: number): string {
	return thumbnails[id]?.status === 'failed'
		? copy('interface.picker_draw_failed')
		: copy('interface.picker_no_thumbnail');
}

/** Enlarges a mostly blank page inside its frame, once the picture has arrived. */
function frame(event: Event): void {
	const image = event.target as HTMLImageElement;
	const canvas = document.createElement('canvas');
	canvas.width = image.naturalWidth;
	canvas.height = image.naturalHeight;
	const context = canvas.getContext('2d');
	if (context === null || canvas.width === 0 || canvas.height === 0) return;

	context.drawImage(image, 0, 0);
	image.style.transform = `scale(${pageZoom(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)})`;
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
	if (draft.value !== null) select(draft.value);
	closePicker();
}

function forget(keep: readonly number[] = []): void {
	for (const id of store.release(keep)) delete thumbnails[id];
}

/** Only the cards on screen ask for their picture (S22). */
const cards = ref<HTMLElement | null>(null);
let cardObserver: IntersectionObserver | null = null;

function observeCards(): void {
	cardObserver?.disconnect();
	cardObserver = null;

	if (!open.value || cards.value === null) return;

	if (typeof IntersectionObserver === 'undefined') {
		void store.load(matches.value.map((option) => option.value));

		return;
	}

	cardObserver = new IntersectionObserver((entries) => {
		const visible = entries.filter((entry) => entry.isIntersecting).map((entry) => Number((entry.target as HTMLElement).dataset.id));

		if (visible.length > 0) void store.load(visible);
	});
	for (const card of cards.value.children) cardObserver.observe(card);
}

watch([cards, matches], observeCards, { flush: 'post' });
watch(open, (isOpen) => {
	if (isOpen) return;

	cardObserver?.disconnect();
	const chosen = selected.value === null ? [] : [selected.value];

	forget(chosen);
	// An unfinished picture of the chosen template was dropped with the rest.
	void store.load(chosen);
});

async function load(collection: string): Promise<void> {
	forget();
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
		if (selected.value !== null) void store.load([selected.value]);
	} catch {
		if (target.value === collection) failed.value = true;
	} finally {
		if (target.value === collection) loading.value = false;
	}
}

watch(target, (collection) => { void load(collection); }, { immediate: true });
watch(selected, (id) => {
	if (id !== null && ids.value.includes(id)) void store.load([id]);
});
onBeforeUnmount(forget);
onBeforeUnmount(() => cardObserver?.disconnect());
</script>

<template>
	<div class="collection-template" :aria-busy="loading">
		<div class="chosen">
			<template v-if="selected !== null">
				<span v-if="thumbnails[selected]?.status === 'ready'" class="paper"><img :src="(thumbnails[selected] as { url: string }).url" alt="" @load="frame"></span>
				<v-skeleton-loader v-else-if="thumbnails[selected]?.status === 'loading'" class="paper" type="block" />
				<span v-else class="paper empty" aria-hidden="true"><v-icon name="picture_as_pdf" /></span>
			</template>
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
		<p v-else-if="selected !== null" class="collection-template-hint">{{ copy('interface.template_approximate') }}</p>

		<v-drawer :model-value="open" :title="copy('interface.choose_template')" icon="picture_as_pdf" @update:model-value="open = $event" @cancel="closePicker">
			<template #actions>
				<v-button :disabled="draft === null" @click="useDraft">{{ copy('interface.picker_use') }}</v-button>
			</template>
			<div class="picker">
				<v-input v-model="query" type="search" :nullable="false" :placeholder="copy('interface.picker_search')" :aria-label="copy('interface.picker_search')">
					<template #prepend><v-icon name="search" /></template>
				</v-input>
				<p class="collection-template-hint">{{ copy('interface.picker_note') }}</p>
				<v-notice v-if="down" type="warning" multiline>
					<template #title>{{ copy('interface.picker_down_title') }}</template>
					<p>{{ copy('interface.picker_down') }}</p>
					<v-button small secondary @click="store.retry(ids)">{{ copy('interface.picker_retry') }}</v-button>
				</v-notice>
				<p v-else-if="drawing" class="collection-template-hint" role="status">{{ copy('interface.picker_loading') }}</p>
				<v-info v-if="matches.length === 0" icon="search" :title="copy('interface.picker_no_results_title')" center>
					{{ copy('interface.picker_no_results', { query }) }}
					<template #append><v-button secondary @click="query = ''">{{ copy('interface.picker_clear_search') }}</v-button></template>
				</v-info>
				<div v-else ref="cards" class="cards" role="radiogroup" :aria-label="copy('interface.choose_template')">
					<label v-for="option in matches" :key="option.value" :data-id="option.value" class="card" :class="{ picked: draft === option.value }">
						<input v-model="draft" type="radio" name="pdf-studio-template" :value="option.value">
						<span v-if="thumbnails[option.value]?.status === 'ready'" class="paper"><img :src="(thumbnails[option.value] as { url: string }).url" alt="" @load="frame"></span>
						<v-skeleton-loader v-else-if="thumbnails[option.value]?.status === 'loading'" class="paper" type="block" />
						<span v-else class="paper empty"><v-icon name="picture_as_pdf" />{{ placeholder(option.value) }}</span>
						<v-icon v-if="draft === option.value" class="check" name="check_circle" />
						<strong>{{ option.text }}</strong>
						<small class="collection-template-hint">{{ themeLabel(option.value) }}</small>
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
.chosen .paper { width: 4.5rem; }
.chosen-name { display: flex; flex: 1; flex-direction: column; min-width: 8rem; }
.paper { display: block; width: 100%; aspect-ratio: 210 / 297; overflow: hidden; background: #fff; border: var(--theme--border-width, 2px) solid var(--theme--border-color-subdued, #e4eaf1); border-radius: var(--theme--border-radius, 6px); }
.paper img { display: block; width: 100%; transform-origin: top left; }
.paper.empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.25rem; box-sizing: border-box; color: var(--theme--foreground-subdued, #596579); background: var(--theme--background-subdued, #f0f4f9); font-size: 0.75rem; text-align: center; }
.paper.v-skeleton-loader { height: auto; }
.picker { display: flex; flex-direction: column; gap: 1rem; padding: var(--content-padding, 1rem); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: 1rem; }
.card { position: relative; display: flex; flex-direction: column; gap: 0.25rem; cursor: pointer; }
.card input { position: absolute; opacity: 0; pointer-events: none; }
.card.picked .paper { border-color: var(--theme--primary, #6644ff); }
.card input:focus-visible ~ .paper { outline: 2px solid var(--theme--primary, #6644ff); outline-offset: 2px; }
.card .check { position: absolute; top: 0.375rem; right: 0.375rem; --v-icon-color: var(--theme--primary, #6644ff); }
</style>
