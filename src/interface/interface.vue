<template>
	<div class="actions" :aria-busy="loading">
		<button type="button" :disabled="!ready || loading" @click="run('preview')">{{ ui('interface.preview') }}</button>
		<button type="button" :disabled="!ready || loading" @click="run('download')">{{ ui('interface.download') }}</button>
		<p v-if="!ready" class="hint" role="status">{{ ui('interface.save_first') }}</p>
		<p v-if="loading" role="status">{{ status }}</p>
		<p v-if="error" role="alert">{{ error }}</p>
		<dialog ref="dialog" class="preview-dialog" :aria-labelledby="`${instanceId}-preview-title`" @close="closePreview">
			<h2 :id="`${instanceId}-preview-title`">{{ dialogTitle }}</h2>
			<div class="dialog-toolbar">
				<div class="preview-zoom" role="group" :aria-label="ui('interface.preview_toolbar')">
					<button type="button" class="zoom-button" :disabled="!canZoomOut" :aria-label="ui('interface.zoom_out')" :title="ui('interface.zoom_out')" @click="zoomOut">−</button>
					<span class="zoom-level" aria-live="polite">{{ zoomPercent }}%</span>
					<button type="button" class="zoom-button" :disabled="!canZoomIn" :aria-label="ui('interface.zoom_in')" :title="ui('interface.zoom_in')" @click="zoomIn">+</button>
					<button type="button" class="zoom-fit secondary" @click="fitPreview">{{ ui('interface.fit_page') }}</button>
				</div>
				<div class="dialog-actions">
					<button type="button" @click="dialog?.close()">{{ closeLabel }}</button>
					<a v-if="previewUrl" class="open-tab secondary" :href="previewUrl" target="_blank" rel="noopener">{{ ui('interface.open_new_tab') }}</a>
				</div>
			</div>
			<div v-if="preview" ref="previewStage" class="preview-stage">
				<div class="preview-canvas">
					<div class="preview-sheet-frame" :style="previewFrameStyle">
						<iframe title="PDF document preview" sandbox="" :srcdoc="preview" :style="previewIframeStyle"></iframe>
					</div>
				</div>
			</div>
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
import { useApi, useStores } from '@directus/extensions-sdk';
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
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
	notifyToast,
	templateOptionLabel,
} from './actions.ts';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';
import type { ApiClient, ItemAction, StoresLike, TemplateRow } from './actions.ts';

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
		const stores = useStores() as unknown as StoresLike;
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
		const previewStage = ref<HTMLDivElement | null>(null);
		const previewFrameStyle = ref<Record<string, string>>({});
		const previewIframeStyle = ref<Record<string, string>>({});
		const previewFitScale = ref(1);
		const zoom = ref(1);
		const MIN_ZOOM = 0.5;
		const MAX_ZOOM = 4;
		const ZOOM_STEP = 1.25;
		const canZoomIn = computed(() => zoom.value < MAX_ZOOM);
		const canZoomOut = computed(() => zoom.value > MIN_ZOOM);
		const zoomPercent = computed(() => Math.max(1, Math.round(previewFitScale.value * zoom.value * 100)));
		let stageObserver: ResizeObserver | null = null;
		const ready = computed(() => isReadyForRecordActions(props.collection, props.primaryKey));
		const dialogTitle = ui('interface.dialog_preview_title');
		const closeLabel = ui('interface.close_preview');
		let previewObjectUrl: string | null = null;

		const MM_TO_PX = 96 / 25.4;
		const CANVAS_PADDING_PX = 32;
		const PAGE_SLACK_PX = 2;

		/** Reads the real @page size embedded in the preview sheet CSS (S40). */
		function previewPageMetrics(html: string): { width: number; height: number } {
			const rule = /\.pdf-studio-page\s*\{[^}]*\}/.exec(html)?.[0] ?? '';
			const millimeters = (pattern: RegExp, fallback: number): number => {
				const value = Number(pattern.exec(rule)?.[1]);

				return Number.isFinite(value) && value > 0 ? value : fallback;
			};

			return {
				width: millimeters(/width:\s*([\d.]+)mm/, 210) * MM_TO_PX,
				height: millimeters(/min-height:\s*([\d.]+)mm/, 297) * MM_TO_PX,
			};
		}

		/**
		 * Fits the page sheet to the available box (S48).
		 *
		 * The iframe keeps the page's real pixel size and is scaled down as one canvas
		 * so the whole sheet fits both width and height, centered and without scrollbars.
		 */
		function updatePreviewLayout(): void {
			const stage = previewStage.value;
			const html = preview.value;

			if (!stage || html === '') return;

			const style = getComputedStyle(stage);
			const box = stage.getBoundingClientRect();
			const width = box.width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
			const height = box.height - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth);

			if (width <= 0 || height <= 0) return;

			const page = previewPageMetrics(html);
			const baseWidth = page.width + CANVAS_PADDING_PX + PAGE_SLACK_PX;
			const baseHeight = page.height + CANVAS_PADDING_PX + PAGE_SLACK_PX;
			const fitScale = Math.min(1, width / baseWidth, height / baseHeight);
			previewFitScale.value = fitScale;
			const scale = fitScale * zoom.value;

			previewFrameStyle.value = {
				width: `${Math.floor(baseWidth * scale)}px`,
				height: `${Math.floor(baseHeight * scale)}px`,
			};
			previewIframeStyle.value = { width: `${baseWidth}px`, height: `${baseHeight}px`, transform: `scale(${scale})` };
		}

		function zoomIn(): void {
			zoom.value = Math.min(MAX_ZOOM, Math.round(zoom.value * ZOOM_STEP * 100) / 100);
			updatePreviewLayout();
		}

		function zoomOut(): void {
			zoom.value = Math.max(MIN_ZOOM, Math.round((zoom.value / ZOOM_STEP) * 100) / 100);
			updatePreviewLayout();
		}

		function fitPreview(): void {
			zoom.value = 1;
			updatePreviewLayout();
			const stage = previewStage.value;

			if (stage) {
				stage.scrollLeft = 0;
				stage.scrollTop = 0;
			}
		}

		function observePreviewStage(): void {
			stageObserver?.disconnect();
			stageObserver = null;

			if (!previewStage.value || typeof ResizeObserver === 'undefined') return;

			stageObserver = new ResizeObserver(() => updatePreviewLayout());
			stageObserver.observe(previewStage.value);
		}

		watch(preview, async (value) => {
			if (value === '') {
				stageObserver?.disconnect();
				stageObserver = null;
				previewFrameStyle.value = {};
				previewIframeStyle.value = {};
				return;
			}

			await nextTick();
			observePreviewStage();
			updatePreviewLayout();
		});

		onMounted(() => {
			window.addEventListener('resize', updatePreviewLayout);
		});

		onBeforeUnmount(() => {
			releasePreviewUrl();
			window.removeEventListener('resize', updatePreviewLayout);
			stageObserver?.disconnect();
			stageObserver = null;
		});

		async function run(action: ItemAction): Promise<void> {
			if (!ready.value || loading.value) return;
			loading.value = true;
			error.value = '';
			status.value = ui('interface.loading_templates');
			if (action === 'download') notifyToast(stores, 'PDF Studio', ui('interface.generating_pdf'), 'warning');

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
					zoom.value = 1;
					previewFitScale.value = 1;
					preview.value = safePreviewDocument(String(result.response?.data));
					previewObjectUrl = URL.createObjectURL(new Blob([preview.value], { type: 'text/html;charset=utf-8' }));
					previewUrl.value = previewObjectUrl;
					await nextTick();
					dialog.value?.showModal();
					await nextTick();
					updatePreviewLayout();
				} else {
					notifyToast(stores, 'PDF Studio', ui('interface.downloaded', { filename: filenameToast(result) }), 'success');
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
				notifyToast(stores, 'PDF Studio', error.value, 'error');
			} finally {
				loading.value = false;
				status.value = '';
			}
		}

		/** The downloaded document's name, for the success toast (S42). */
		function filenameToast(result: { response?: { headers?: Record<string, string> } }): string {
			return suggestedFilename(result.response?.headers?.['content-disposition'] ?? null);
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
			previewStage,
			previewFrameStyle,
			previewIframeStyle,
			zoomPercent,
			canZoomIn,
			canZoomOut,
			zoomIn,
			zoomOut,
			fitPreview,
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
dialog { inset: 0; margin: auto; width: 96vw; height: 94vh; max-width: 100vw; max-height: 100dvh; box-sizing: border-box; border: 0; border-radius: var(--theme--border-radius, 8px); background: var(--theme--background, #fff); color: var(--theme--foreground, #18202a); padding: clamp(0.625rem, 2vw, 1.25rem); }
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: rgb(0 0 0 / 0.55); }
dialog h2 { flex: 0 0 auto; margin: 0 0 0.5rem; font-size: clamp(1rem, 2.2vw, 1.25rem); }
.dialog-toolbar { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 0.75rem; }
.preview-zoom { display: flex; align-items: center; gap: 0.375rem; }
.zoom-level { min-inline-size: 3.25rem; text-align: center; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
button.zoom-button { min-width: 2.25rem; min-height: 2.25rem; padding: 0.25rem 0.5rem; font-size: 1rem; line-height: 1; }
button.zoom-fit { min-height: 2.25rem; padding: 0.35rem 0.65rem; font-size: 0.8125rem; }
.dialog-actions { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: 0.625rem; }
a.open-tab { display: inline-flex; align-items: center; min-height: 2.5rem; padding: 0.5rem 0.875rem; border: 1px dashed var(--theme--primary, #6644ff); border-radius: var(--theme--border-radius, 6px); color: var(--theme--primary, #6644ff); font-weight: 600; text-decoration: none; }
.preview-stage { flex: 1 1 auto; min-height: 0; margin-top: 0.75rem; overflow: auto; background: #525659; border: 1px solid var(--theme--border-color, #ccc); }
.preview-canvas { display: flex; align-items: center; justify-content: center; width: max-content; min-width: 100%; height: max-content; min-height: 100%; box-sizing: border-box; }
.preview-sheet-frame { position: relative; flex: 0 0 auto; overflow: hidden; }
.preview-sheet-frame iframe { position: absolute; top: 0; left: 0; border: 1px solid var(--theme--border-color, #ccc); background: #525659; transform-origin: top left; }

@media (max-width: 700px), (max-height: 560px) {
	dialog { width: 100vw; height: 100vh; height: 100dvh; max-width: 100vw; max-height: 100dvh; border-radius: 0; padding: 0.5rem 0.625rem; }
	.dialog-toolbar { flex-direction: column; align-items: stretch; }
	.preview-zoom { justify-content: center; }
	.dialog-actions { gap: 0.5rem; }
	.dialog-actions button, a.open-tab { flex: 1 1 auto; justify-content: center; text-align: center; }
}
</style>
