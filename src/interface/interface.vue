<template>
	<div class="actions" :aria-busy="loading">
		<button type="button" :disabled="!ready || loading" @click="run('preview')">{{ ui('interface.preview') }}</button>
		<button type="button" :disabled="!ready || loading" @click="run('download')">{{ ui('interface.download') }}</button>
		<p v-if="!ready" class="hint" role="status">{{ ui('interface.save_first') }}</p>
		<p v-if="loading" role="status">{{ status }}</p>
		<p v-if="error" role="alert">{{ error }}</p>
		<dialog ref="dialog" :aria-labelledby="`${instanceId}-preview-title`" @close="closePreview">
			<h2 :id="`${instanceId}-preview-title`">{{ dialogTitle }}</h2>
			<div class="dialog-actions">
				<button type="button" @click="dialog?.close()">{{ closeLabel }}</button>
				<a v-if="previewUrl" class="open-tab secondary" :href="previewUrl" target="_blank" rel="noopener">{{ ui('interface.open_new_tab') }}</a>
			</div>
			<iframe v-if="preview" title="PDF document preview" sandbox="" :srcdoc="preview"></iframe>
		</dialog>
		<label v-if="choices.length > 1" :for="`${instanceId}-template-choice`">{{ ui('interface.template_label') }}</label>
		<select
			v-if="choices.length > 1"
			:id="`${instanceId}-template-choice`"
			v-model="selectedTemplate"
			:disabled="loading"
			@change="rememberTemplate"
		>
			<option value="">{{ ui('interface.choose_template') }}</option>
			<option v-for="template in choices" :key="template.id" :value="String(template.id)">{{ templateOptionLabel(template, locale) }}</option>
		</select>
		<p v-if="choices.length > 1" class="hint">{{ ui('interface.default_template_hint') }}</p>
	</div>
</template>

<script lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, useId } from 'vue';
import {
	canPersistDefaultTemplate,
	defaultTemplateFromOptions,
	initialTemplateSelection,
	isReadyForRecordActions,
	ItemActionError,
	persistDefaultTemplate,
	requestItemDocument,
	safePreviewDocument,
	selectedTemplateId,
	suggestedFilename,
	templateOptionLabel,
} from './actions.ts';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';
import type { ApiClient, ItemAction, TemplateRow } from './actions.ts';

/**
 * The item actions interface (S2, S15, S21, S22).
 *
 * Everything it displays comes from the host context — the collection and primary key,
 * the field configuration and the field options — plus the authenticated endpoints.
 * Nothing here writes a record: the only write this component can perform is the
 * optional field-options default, and that one is best effort.
 */
export default defineComponent({
	props: {
		collection: { type: String, required: true },
		primaryKey: { type: [String, Number], default: null },
		/** The field this interface is configured on; `meta.options` carries its options. */
		field: { type: Object, default: null },
		/** The field key, for hosts that pass it beside `field`. */
		fieldName: { type: String, default: '' },
		/** True when the host does not allow editing this field; informational only, never a gate (S15). */
		disabled: { type: Boolean, default: false },
	},
	setup(props) {
		const api = useApi();
		const instanceId = `pdf-studio-${useId().replace(/:/g, '-')}`;
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
		const fieldOptions = computed<unknown>(() => (props.field as { meta?: { options?: unknown } } | null)?.meta?.options ?? null);
		const fieldKey = computed<string>(() => {
			const configured = (props.field as { field?: unknown } | null)?.field;

			if (typeof configured === 'string' && configured !== '') return configured;

			return props.fieldName;
		});
		const defaultTemplate = computed(() => defaultTemplateFromOptions(fieldOptions.value));
		const choices = ref<TemplateRow[]>([]);
		const selectedTemplate = ref(defaultTemplate.value ?? '');
		const loading = ref(false);
		const status = ref('');
		const error = ref('');
		const preview = ref('');
		const previewUrl = ref('');
		const dialog = ref<HTMLDialogElement | null>(null);
		const ready = computed(() => isReadyForRecordActions(props.collection, props.primaryKey));
		const dialogTitle = ui('interface.dialog_preview_title');
		const closeLabel = ui('interface.close_preview');
		let previewObjectUrl: string | null = null;

		onBeforeUnmount(() => {
			releasePreviewUrl();
		});

		async function run(action: ItemAction): Promise<void> {
			if (!ready.value || loading.value) return;
			loading.value = true;
			error.value = '';
			status.value = ui('interface.loading_templates');

			try {
				const result = await requestItemDocument(api as unknown as ApiClient, {
					collection: props.collection,
					id: String(props.primaryKey),
					action,
					selectedTemplate: selectedTemplate.value,
					defaultTemplate: defaultTemplate.value,
					locale,
				});
				choices.value = result.choices;
				if (result.requiresChoice) {
					selectedTemplate.value = initialTemplateSelection(choices.value, defaultTemplate.value);
					status.value = '';
					return;
				}
				selectedTemplate.value = result.templateId ?? selectedTemplate.value;
				status.value = action === 'preview' ? ui('interface.loading_preview') : ui('interface.generating_pdf');

				if (action === 'preview') {
					releasePreviewUrl();
					preview.value = safePreviewDocument(String(result.response?.data));
					previewObjectUrl = URL.createObjectURL(new Blob([preview.value], { type: 'text/html;charset=utf-8' }));
					previewUrl.value = previewObjectUrl;
					await nextTick();
					dialog.value?.showModal();
				} else {
					const objectUrl = URL.createObjectURL(result.response?.data as Blob);
					const link = document.createElement('a');
					link.href = objectUrl;
					link.download = suggestedFilename(result.response?.headers?.['content-disposition'] ?? null);
					document.body.appendChild(link);
					link.click();
					link.remove();
					window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
				}
			} catch (cause) {
				error.value = messageFor(cause, action);
			} finally {
				loading.value = false;
				status.value = '';
			}
		}

		/** One failure, one sentence: the server's own localized message or the generic fallback, plus the refresh hint for a 404 (S15, S22). */
		function messageFor(cause: unknown, action: ItemAction): string {
			if (cause instanceof ItemActionError) {
				if (cause.reason === 'unsaved') return ui('interface.save_first');
				if (cause.reason === 'no-templates') return ui('interface.no_templates');
				if (cause.reason === 'template-list-incomplete') return cause.serverMessage ?? ui('interface.list_incomplete');
				if (cause.reason === 'template-list') return cause.serverMessage ?? ui('interface.list_failed');

				const fallback = action === 'preview'
					? ui('interface.preview_failed')
					: ui('interface.download_failed');
				const base = cause.serverMessage ?? fallback;

				return cause.status === 404 ? `${base} ${ui('interface.refresh_advisory')}` : base;
			}

			return ui('interface.generic_failed');
		}

		/**
		 * Remember an explicit choice as the field default (S15, S21).
		 *
		 * Attempted for any named field configuration write: the host's `disabled` speaks about
		 * editing the field value in the form, and this writes `meta.options` instead. It stays
		 * best effort — a role without field-write permission gets a swallowed failure.
		 */
		function rememberTemplate(): void {
			const chosen = selectedTemplateId(choices.value, selectedTemplate.value);
			if (chosen === null) return;
			if (!canPersistDefaultTemplate({ fieldName: fieldKey.value })) return;

			void persistDefaultTemplate(api as unknown as ApiClient, {
				collection: props.collection,
				fieldName: fieldKey.value,
				options: fieldOptions.value,
				templateId: chosen,
			});
		}

		function closePreview(): void {
			preview.value = '';
		}

		function releasePreviewUrl(): void {
			if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
			previewObjectUrl = null;
			previewUrl.value = '';
		}

		return {
			instanceId,
			locale,
			choices,
			selectedTemplate,
			loading,
			status,
			error,
			preview,
			previewUrl,
			dialog,
			dialogTitle,
			closeLabel,
			ready,
			ui,
			run,
			rememberTemplate,
			closePreview,
			templateOptionLabel,
		};
	},
});
</script>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.625rem; color: var(--theme--foreground, #18202a); }
button { min-height: 2.5rem; padding: 0.5rem 0.875rem; border: 1px solid var(--theme--primary, #6644ff); border-radius: var(--theme--border-radius, 6px); background: var(--theme--primary, #6644ff); color: var(--theme--primary-foreground, #fff); font: inherit; font-weight: 600; cursor: pointer; }
button.secondary { background: var(--theme--background, #fff); color: var(--theme--primary, #6644ff); border-style: dashed; }
button:hover:not(:disabled) { filter: brightness(0.94); }
button:focus-visible, select:focus-visible, a:focus-visible { outline: 3px solid var(--theme--primary, #6644ff); outline-offset: 2px; }
button:disabled { cursor: not-allowed; opacity: 0.58; }
select { min-height: 2.5rem; padding: 0.5rem 2rem 0.5rem 0.75rem; border: 1px solid var(--theme--border-color, #aeb6c2); border-radius: var(--theme--border-radius, 6px); background: var(--theme--background, #fff); color: inherit; font: inherit; }
.actions p { flex-basis: 100%; margin: 0; }
.hint { color: var(--theme--foreground-subdued, #596579); }
a { color: var(--theme--primary, #6644ff); }
dialog { width: min(90vw, 72rem); height: min(85vh, 55rem); border: 0; border-radius: var(--theme--border-radius, 8px); background: var(--theme--background, #fff); color: var(--theme--foreground, #18202a); padding: 1rem 1.25rem; }
dialog::backdrop { background: rgb(0 0 0 / 0.55); }
.dialog-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.625rem; }
a.open-tab { display: inline-flex; align-items: center; min-height: 2.5rem; padding: 0.5rem 0.875rem; border: 1px dashed var(--theme--primary, #6644ff); border-radius: var(--theme--border-radius, 6px); color: var(--theme--primary, #6644ff); font-weight: 600; text-decoration: none; }
iframe { width: 100%; height: calc(100% - 3rem); border: 1px solid var(--theme--border-color, #ccc); margin-top: 0.75rem; }
</style>
