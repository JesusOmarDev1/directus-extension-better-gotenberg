<template>
	<div class="actions" :aria-busy="loading">
		<button type="button" :disabled="!ready || loading" @click="run('preview')">Preview</button>
		<button type="button" :disabled="!ready || loading" @click="run('download')">Download PDF</button>
		<button
			v-if="showRegenerate"
			type="button"
			class="secondary"
			:disabled="!ready || loading"
			:title="regenerateHint"
			@click="run('regenerate')"
		>Regenerate</button>
		<p v-if="linkedLabel" class="linked">{{ linkedLabel }}</p>
		<p v-if="!ready" class="hint" role="status">Save this record before using PDF Studio actions.</p>
		<p v-if="loading" role="status">{{ status }}</p>
		<p v-if="error" role="alert">{{ error }}</p>
		<dialog ref="dialog" :aria-labelledby="`${instanceId}-preview-title`" @close="closePreview">
			<h2 :id="`${instanceId}-preview-title`">{{ dialogTitle }}</h2>
			<button type="button" @click="dialog?.close()">Close preview</button>
			<a v-if="pdfUrl" :href="pdfUrl" :download="pdfFilename">Download this PDF</a>
			<iframe v-if="preview" title="PDF document preview" sandbox="" :srcdoc="preview"></iframe>
			<iframe v-if="pdfUrl" :src="pdfUrl" title="Regenerated PDF preview" class="pdf"></iframe>
		</dialog>
		<label v-if="choices.length > 1" :for="`${instanceId}-template-choice`">Template</label>
		<select
			v-if="choices.length > 1"
			:id="`${instanceId}-template-choice`"
			v-model="selectedTemplate"
			:disabled="loading"
			@change="rememberTemplate"
		>
			<option value="">Choose a template</option>
			<option v-for="template in choices" :key="template.id" :value="String(template.id)">Template {{ template.id }}</option>
		</select>
	</div>
</template>

<script lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, defineComponent, inject, nextTick, onBeforeUnmount, ref, useId } from 'vue';
import {
	canPersistDefaultTemplate,
	canRegenerate,
	defaultTemplateFromOptions,
	initialTemplateSelection,
	isReadyForRecordActions,
	ItemActionError,
	linkedFileField,
	linkedFileLabel,
	linkedFileMetadata,
	persistDefaultTemplate,
	requestItemDocument,
	safePreviewDocument,
	selectedTemplateId,
	suggestedFilename,
	versionMismatchAdvisory,
} from './actions.ts';
import type { ApiClient, ItemAction, TemplateRow } from './actions.ts';

/**
 * The item actions interface (S2, S15).
 *
 * Everything it displays comes from three places the host already gave it — the
 * collection and primary key, the item payload in the form (`props.item`, or the
 * injected form values) and the field options — plus the authenticated endpoints.
 * Nothing here writes a record: the only write this component can perform is the
 * optional field-options default, and that one is best effort.
 */
export default defineComponent({
	props: {
		collection: { type: String, required: true },
		primaryKey: { type: [String, Number], default: null },
		/** The record being edited, when the host passes it to the interface. */
		item: { type: [Object, Array], default: null },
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
		/** The form values Directus provides to interfaces rendered inside an item form. */
		const injectedValues = inject<{ value: Record<string, unknown> | null } | null>('values', null);
		const itemPayload = computed<unknown>(() => props.item ?? injectedValues?.value ?? null);
		const fieldOptions = computed<unknown>(() => (props.field as { meta?: { options?: unknown } } | null)?.meta?.options ?? null);
		const fieldKey = computed<string>(() => {
			const configured = (props.field as { field?: unknown } | null)?.field;

			if (typeof configured === 'string' && configured !== '') return configured;

			return props.fieldName;
		});
		const linkedField = computed(() => linkedFileField(fieldOptions.value));
		const defaultTemplate = computed(() => defaultTemplateFromOptions(fieldOptions.value));
		const linkedLabel = computed(() => linkedFileLabel(
			linkedFileMetadata(itemPayload.value, linkedField.value),
			typeof navigator === 'undefined' ? null : navigator.language,
		));
		const choices = ref<TemplateRow[]>([]);
		const selectedTemplate = ref(defaultTemplate.value ?? '');
		const loading = ref(false);
		const status = ref('');
		const error = ref('');
		const preview = ref('');
		const pdfUrl = ref('');
		const pdfFilename = ref('');
		const dialog = ref<HTMLDialogElement | null>(null);
		const ready = computed(() => isReadyForRecordActions(props.collection, props.primaryKey));
		const showRegenerate = computed(() => ready.value && canRegenerate(itemPayload.value, linkedField.value));
		const dialogTitle = computed(() => (pdfUrl.value === '' ? 'PDF preview' : 'Regenerated PDF'));
		const regenerateHint = 'Generates a fresh PDF for preview and download. Nothing is saved to the record or to Directus Files.';
		let objectUrl: string | null = null;

		onBeforeUnmount(() => {
			releaseUrl();
			releasePdfUrl();
		});

		async function run(action: ItemAction): Promise<void> {
			if (!ready.value || loading.value) return;
			loading.value = true;
			error.value = '';
			status.value = 'Loading readable templates…';

			try {
				const result = await requestItemDocument(api as unknown as ApiClient, {
					collection: props.collection,
					id: String(props.primaryKey),
					action,
					selectedTemplate: selectedTemplate.value,
					defaultTemplate: defaultTemplate.value,
				});
				choices.value = result.choices;
				if (result.requiresChoice) {
					selectedTemplate.value = initialTemplateSelection(choices.value, defaultTemplate.value);
					status.value = '';
					return;
				}
				selectedTemplate.value = result.templateId ?? selectedTemplate.value;
				status.value = action === 'preview' ? 'Loading preview…' : 'Generating PDF…';

				if (action === 'preview') {
					preview.value = safePreviewDocument(String(result.response?.data));
					await nextTick();
					dialog.value?.showModal();
				} else if (action === 'download') {
					releaseUrl();
					objectUrl = URL.createObjectURL(result.response?.data as Blob);
					const link = document.createElement('a');
					link.href = objectUrl;
					link.download = suggestedFilename(result.response?.headers?.['content-disposition'] ?? null);
					document.body.appendChild(link);
					link.click();
					link.remove();
					window.setTimeout(releaseUrl, 1000);
				} else {
					releasePdfUrl();
					pdfUrl.value = URL.createObjectURL(result.response?.data as Blob);
					pdfFilename.value = suggestedFilename(result.response?.headers?.['content-disposition'] ?? null);
					await nextTick();
					dialog.value?.showModal();
				}
			} catch (cause) {
				error.value = messageFor(cause, action);
			} finally {
				loading.value = false;
				status.value = '';
			}
		}

		/** One failure, one sentence: what to check, plus the refresh hint for a 404 (S15). */
		function messageFor(cause: unknown, action: ItemAction): string {
			if (cause instanceof ItemActionError) {
				if (cause.reason === 'unsaved') return 'Save this record before using PDF Studio actions.';
				if (cause.reason === 'no-templates') return 'No readable PDF Studio template is configured for this collection.';
				if (cause.reason === 'template-list-incomplete') return 'The readable PDF Studio templates could not be listed completely. Refine template access or contact an administrator.';
				if (cause.reason === 'template-list') return 'PDF Studio could not list readable templates. Check read access to pdf_templates, then try again.';

				const base = action === 'preview'
					? 'Preview failed. Check that this record and its template and theme are readable, then try again.'
					: action === 'regenerate'
						? 'The fresh PDF could not be generated. Check that this record and its template and theme are readable, then try again.'
						: 'PDF download failed. Check that this record and its template and theme are readable, then try again.';
				const advisory = versionMismatchAdvisory(cause.status);

				return advisory === null ? base : `${base} ${advisory}`;
			}

			return 'PDF Studio could not complete the request. Check the Directus log for the details.';
		}

		/**
		 * Remember an explicit choice as the field default (S15).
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
			releasePdfUrl();
		}

		function releaseUrl(): void {
			if (objectUrl) URL.revokeObjectURL(objectUrl);
			objectUrl = null;
		}

		function releasePdfUrl(): void {
			if (pdfUrl.value !== '') URL.revokeObjectURL(pdfUrl.value);
			pdfUrl.value = '';
			pdfFilename.value = '';
		}

		return {
			instanceId,
			choices,
			selectedTemplate,
			loading,
			status,
			error,
			preview,
			pdfUrl,
			pdfFilename,
			dialog,
			dialogTitle,
			ready,
			showRegenerate,
			regenerateHint,
			linkedLabel,
			run,
			rememberTemplate,
			closePreview,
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
.actions .linked { flex-basis: auto; color: var(--theme--foreground-subdued, #596579); font-size: 0.875rem; }
.hint { color: var(--theme--foreground-subdued, #596579); }
a { color: var(--theme--primary, #6644ff); }
dialog { width: min(90vw, 72rem); height: min(85vh, 55rem); border: 0; border-radius: var(--theme--border-radius, 8px); background: var(--theme--background, #fff); color: var(--theme--foreground, #18202a); }
dialog::backdrop { background: rgb(0 0 0 / 0.55); }
iframe { width: 100%; height: calc(100% - 3rem); border: 1px solid var(--theme--border-color, #ccc); }
iframe.pdf { height: calc(100% - 5rem); }
</style>
