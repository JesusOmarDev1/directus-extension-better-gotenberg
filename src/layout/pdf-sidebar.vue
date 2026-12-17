<template>
	<details v-if="visible" class="pdf-collection-sidebar">
		<summary>
			<svg class="pdf-section-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8.5 7.5c0 .83-.67 1.5-1.5 1.5H9v2H7.5V7H10c.83 0 1.5.67 1.5 1.5v1zm5 2c0 .83-.67 1.5-1.5 1.5h-2.5V7H15c.83 0 1.5.67 1.5 1.5v3zm4-3H19v1h1.5V11H19v2h-1.5V7h3v1.5zM9 9.5h1v-1H9v1zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm10 5.5h1v-3h-1v3z"/></svg>
			<span class="pdf-section-title">{{ ui('layout.pdf.title') }}</span>
			<svg class="pdf-section-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
		</summary>
		<div class="pdf-section-body" :aria-busy="busy !== null || templatesLoading">
			<p v-if="selectedIds.length === 0" class="pdf-hint">{{ ui('layout.pdf.hint') }}</p>
			<template v-else>
				<p class="pdf-hint">{{ ui('layout.pdf.selected', { count: selectedIds.length }) }}</p>
				<p v-if="selectedIds.length === 1" class="pdf-hint">{{ ui('layout.pdf.output_single') }}</p>
				<template v-else>
					<p class="pdf-hint">{{ ui('layout.pdf.output_merged') }}</p>
					<p class="pdf-hint">{{ ui('layout.pdf.output_zip', { count: selectedIds.length }) }}</p>
				</template>
			</template>
			<p v-if="templatesLoading" role="status">{{ ui('layout.pdf.loading_templates') }}</p>
			<p v-else-if="templateError" role="alert">{{ templateError }}</p>
			<p v-else-if="templates.length === 0" class="pdf-hint">{{ ui('layout.pdf.no_templates') }}</p>
			<template v-else-if="templates.length > 1">
				<label :for="`${instanceId}-template-choice`">{{ ui('layout.pdf.template_label') }}</label>
				<select
					:id="`${instanceId}-template-choice`"
					v-model="selectedTemplate"
					:disabled="busy !== null"
				>
					<option value="">{{ ui('layout.pdf.choose_template') }}</option>
					<option v-for="template in templates" :key="template.id" :value="String(template.id)">{{ templateOptionLabel(template, locale) }}</option>
				</select>
			</template>
			<p v-if="overCeiling" role="alert">{{ ui('layout.pdf.batch_too_large', { count: selectedIds.length, maximum: MAX_BATCH_RECORDS }) }}</p>
			<button type="button" :disabled="!canRun('merged')" @click="run('merged')">
				{{ ui('layout.pdf.merge') }}
			</button>
			<button type="button" class="secondary" :disabled="!canRun('zip')" @click="run('zip')">
				{{ ui('layout.pdf.zip') }}
			</button>
			<p v-if="selectedIds.length > 0 && selectedIds.length < 2 && templates.length > 0 && !overCeiling" class="pdf-hint">{{ ui('layout.pdf.zip_hint') }}</p>
			<p v-if="busy !== null" role="status">{{ ui('interface.generating_pdf') }}</p>
			<p v-if="error" role="alert">{{ error }}</p>
		</div>
	</details>
</template>

<script lang="ts">
import { useApi, useExtensions } from '@directus/extensions-sdk';
import { computed, defineComponent, ref, useId, watch } from 'vue';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from '../shared/http/errors.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { templateOptionLabel } from '../interface/actions.ts';
import type { TemplateRow } from '../interface/actions.ts';
import {
	collectionTemplateSelection,
	CollectionDocumentError,
	exceedsBatchCeiling,
	fetchCollectionTemplates,
	requestCollectionDocument,
	triggerDownload,
} from './actions.ts';
import type { CollectionApiClient, CollectionDocumentOutput } from './actions.ts';

export default defineComponent({
	props: {
		collection: { type: String, default: null },
		selection: { type: Array, default: () => [] },
	},
	setup(props) {
		const api = useApi();
		const instanceId = `pdf-studio-sidebar-${useId().replace(/:/g, '-')}`;
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
		const busy = ref<CollectionDocumentOutput | null>(null);
		const error = ref('');
		const templates = ref<TemplateRow[]>([]);
		const templatesLoading = ref(false);
		const templateError = ref('');
		const selectedTemplate = ref('');
		let templateToken = 0;

		// The sidebar extension reuses the tabular layout id to join the native sidebar.
		// Keep the native layout selector showing one entry per id for this session.
		try {
			const { layouts } = useExtensions();
			const dedupe = (list: unknown): void => {
				if (!Array.isArray(list)) return;
				const seen = new Set<string>();
				for (let index = list.length - 1; index >= 0; index--) {
					const id = String((list[index] as { id?: unknown })?.id ?? '');
					if (seen.has(id)) list.splice(index, 1);
					else seen.add(id);
				}
			};

			watch(layouts, (value) => dedupe(value), { immediate: true });
		} catch {
			// Layout listing is a host UI detail; the sidebar actions still work without it.
		}

		const visible = computed(() => typeof props.collection === 'string' && props.collection !== '' && !props.collection.startsWith('directus_'));
		const selectedIds = computed(() =>
			(Array.isArray(props.selection) ? props.selection : [])
				.map((key) => String(key).trim())
				.filter((key) => key !== ''),
		);
		const overCeiling = computed(() => exceedsBatchCeiling(selectedIds.value.length));

		async function loadTemplates(collection: string): Promise<void> {
			const token = ++templateToken;
			templatesLoading.value = true;
			templateError.value = '';
			templates.value = [];
			selectedTemplate.value = '';

			try {
				const rows = await fetchCollectionTemplates(api as unknown as CollectionApiClient, collection);
				if (token !== templateToken) return;
				templates.value = rows;
				selectedTemplate.value = collectionTemplateSelection(rows, '');
			} catch (cause) {
				if (token !== templateToken) return;
				const serverMessage = await extractApiErrorMessage(cause);
				if (token !== templateToken) return;
				templateError.value = serverMessage ?? ui('layout.pdf.template_list_failed');
			} finally {
				if (token === templateToken) templatesLoading.value = false;
			}
		}

		watch(
			() => [visible.value, props.collection] as const,
			([isVisible, collection]) => {
				error.value = '';

				if (!isVisible || typeof collection !== 'string') {
					templateToken += 1;
					templates.value = [];
					selectedTemplate.value = '';
					templateError.value = '';
					templatesLoading.value = false;
					return;
				}

				void loadTemplates(collection);
			},
			{ immediate: true },
		);

		watch(selectedIds, () => {
			error.value = '';
		});

		function canRun(output: CollectionDocumentOutput): boolean {
			if (busy.value !== null || templatesLoading.value || templateError.value !== '' || templates.value.length === 0) return false;
			if (selectedIds.value.length === 0 || overCeiling.value) return false;
			if (selectedTemplate.value === '') return false;
			if (output === 'zip' && selectedIds.value.length < 2) return false;

			return true;
		}

		async function run(output: CollectionDocumentOutput): Promise<void> {
			if (!canRun(output) || !props.collection) return;

			busy.value = output;
			error.value = '';

			try {
				const result = await requestCollectionDocument(api as unknown as CollectionApiClient, {
					collection: props.collection,
					ids: selectedIds.value,
					output,
					templateId: selectedTemplate.value,
					locale,
				});
				triggerDownload(result.blob, result.filename);
			} catch (cause) {
				const status = cause instanceof CollectionDocumentError ? cause.status : apiFailureStatus(cause);
				const serverMessage = cause instanceof CollectionDocumentError ? cause.serverMessage : await extractApiErrorMessage(cause);
				const base = serverMessage ?? ui('layout.pdf.failed');
				error.value = status === 404 ? `${base} ${ui('interface.refresh_advisory')}` : base;
			} finally {
				busy.value = null;
			}
		}

		return {
			instanceId,
			locale,
			MAX_BATCH_RECORDS,
			visible,
			selectedIds,
			overCeiling,
			templates,
			templatesLoading,
			templateError,
			selectedTemplate,
			busy,
			error,
			ui,
			canRun,
			run,
			templateOptionLabel,
		};
	},
});
</script>

<style scoped>
.pdf-collection-sidebar {
	border-block: var(--theme--sidebar--section--border-width, 1px) solid var(--theme--sidebar--section--border-color, var(--theme--border-color, #e4e7ec));
}

summary {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	min-height: var(--sidebar-section-trigger-height, 46px);
	padding-inline: var(--sidebar-section-content-padding, 1.25rem);
	cursor: pointer;
	list-style: none;
	color: var(--theme--sidebar--section--toggle--foreground, var(--theme--foreground, #18202a));
	font-weight: 600;
}

summary::-webkit-details-marker {
	display: none;
}

.pdf-section-icon {
	inline-size: 1.25rem;
	block-size: 1.25rem;
	flex: 0 0 auto;
}

.pdf-section-title {
	flex: 1;
}

.pdf-section-chevron {
	inline-size: 1.25rem;
	block-size: 1.25rem;
	transition: transform var(--fast, 125ms) var(--transition, ease);
}

details[open] .pdf-section-chevron {
	transform: rotate(-90deg);
}

.pdf-section-body {
	display: flex;
	flex-direction: column;
	gap: 0.625rem;
	padding: 0 1.25rem 1.5rem;
}

.pdf-hint {
	margin: 0;
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.875rem;
}

label {
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.875rem;
}

select {
	min-height: 2.5rem;
	padding: 0.5rem 2rem 0.5rem 0.75rem;
	border: 1px solid var(--theme--border-color, #aeb6c2);
	border-radius: var(--theme--border-radius, 6px);
	background: var(--theme--background, #fff);
	color: inherit;
	font: inherit;
}

button {
	min-height: 2.5rem;
	padding: 0.5rem 0.875rem;
	border: 1px solid var(--theme--primary, #6644ff);
	border-radius: var(--theme--border-radius, 6px);
	background: var(--theme--primary, #6644ff);
	color: var(--theme--primary-foreground, #fff);
	font: inherit;
	font-weight: 600;
	cursor: pointer;
}

button.secondary {
	background: transparent;
	color: var(--theme--primary, #6644ff);
}

button:hover:not(:disabled) {
	filter: brightness(0.94);
}

button:disabled {
	cursor: not-allowed;
	opacity: 0.58;
}

button:focus-visible,
summary:focus-visible,
select:focus-visible {
	outline: 3px solid var(--theme--primary, #6644ff);
	outline-offset: 2px;
}
</style>
