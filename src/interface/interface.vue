<template>
	<div class="actions" :aria-busy="loading">
		<v-button class="action-preview" :disabled="!ready || !actionsAvailable || loading" @click="run('preview')">
			<v-icon name="visibility" left aria-hidden="true" />{{ ui('interface.preview') }}
		</v-button>
		<v-button class="action-download" outlined :disabled="!ready || !actionsAvailable || loading" @click="run('download')">
			<v-icon name="download" left aria-hidden="true" />{{ ui('interface.download') }}
		</v-button>
		<p v-if="!ready" class="hint" role="status">{{ ui('interface.save_first') }}</p>
		<p v-else-if="unavailableHint" class="hint" role="status">{{ unavailableHint }}</p>
		<p v-if="loading" role="status">{{ status }}</p>
		<p v-if="error" role="alert">{{ error }}</p>
		<dialog
			ref="dialog"
			class="preview-dialog"
			:aria-labelledby="`${instanceId}-preview-title`"
			@close="closePreview"
			@keydown="handleDialogKeydown"
		>
			<div class="dialog-header">
				<h2 :id="`${instanceId}-preview-title`">{{ dialogTitle }}</h2>
				<v-button class="dialog-close" small secondary :icon="compactLayout" @click="closeDialog">
					<v-icon name="close" left small aria-hidden="true" /><span class="button-label">{{ closeLabel }}</span>
				</v-button>
			</div>
			<div class="dialog-toolbar" role="group" :aria-label="ui('interface.preview_toolbar')">
				<div class="preview-pages" role="group" :aria-label="ui('interface.preview_pages')">
					<v-button
						class="page-prev"
						icon
						small
						secondary
						:disabled="!canGoPrev"
						:title="ui('interface.page_prev')"
						@click="previousPage"
					>
						<v-icon name="chevron_left" small aria-hidden="true" />
						<span class="visually-hidden">{{ ui('interface.page_prev') }}</span>
					</v-button>
					<span class="page-indicator" role="status" :aria-label="ui('interface.page_label', { page: pageNumber, count: pageCount })">
						<span class="page-number">{{ pageNumber }}</span>
						<span aria-hidden="true">/</span>
						<span class="page-count">{{ pageCount }}</span>
					</span>
					<v-button
						class="page-next"
						icon
						small
						secondary
						:disabled="!canGoNext"
						:title="ui('interface.page_next')"
						@click="nextPage"
					>
						<v-icon name="chevron_right" small aria-hidden="true" />
						<span class="visually-hidden">{{ ui('interface.page_next') }}</span>
					</v-button>
				</div>
				<div class="preview-zoom" role="group" :aria-label="ui('interface.preview_view')">
					<v-button
						class="zoom-button zoom-out"
						icon
						small
						secondary
						:disabled="!hasDocument || !canZoomOut"
						:title="ui('interface.zoom_out')"
						@click="zoomOut"
					>
						<v-icon name="zoom_out" small aria-hidden="true" />
						<span class="visually-hidden">{{ ui('interface.zoom_out') }}</span>
					</v-button>
					<span class="zoom-level" aria-live="polite">{{ zoomPercent }}%</span>
					<v-button
						class="zoom-button zoom-in"
						icon
						small
						secondary
						:disabled="!hasDocument || !canZoomIn"
						:title="ui('interface.zoom_in')"
						@click="zoomIn"
					>
						<v-icon name="zoom_in" small aria-hidden="true" />
						<span class="visually-hidden">{{ ui('interface.zoom_in') }}</span>
					</v-button>
					<v-button class="fit-width" small secondary :disabled="!hasDocument" @click="fitWidth">
						<v-icon name="fit_width" left small aria-hidden="true" />{{ ui('interface.fit_width') }}
					</v-button>
				</div>
				<v-overlay
					v-if="compactLayout"
					class="preview-drawer-overlay"
					:active="sidebarOpen"
					absolute
					aria-hidden="true"
					:style="{ '--v-overlay-z-index': 1, '--v-overlay-color': 'rgb(38 50 56 / 0.18)' }"
					@click="closeSidebar"
				/>
				<div
					:id="sidebarId"
					class="preview-sidebar"
					:hidden="compactLayout && !sidebarOpen"
					:role="compactLayout ? 'group' : undefined"
					:aria-label="compactLayout ? ui('interface.more_actions') : undefined"
				>
					<v-button
						ref="sidebarFitPage"
						class="fit-page zoom-fit sidebar-action"
						small
						secondary
						align="left"
						:disabled="!hasDocument"
						@click="fitPage"
					>
						<v-icon name="fit_page" left small aria-hidden="true" />{{ ui('interface.fit_page') }}
					</v-button>
					<v-button
						class="rotate-page sidebar-action"
						small
						secondary
						align="left"
						:disabled="!hasDocument"
						@click="rotatePage"
					>
						<v-icon name="rotate_90_degrees_cw" left small aria-hidden="true" />{{ ui('interface.rotate_page') }}
					</v-button>
					<v-button
						class="preview-download sidebar-action"
						small
						align="left"
						:disabled="!previewUrl || !actionsAvailable"
						@click="downloadPreview"
					>
						<v-icon name="download" left small aria-hidden="true" />{{ ui('interface.download') }}
					</v-button>
					<a
						v-if="previewUrl"
						class="open-tab sidebar-action"
						:href="previewUrl"
						target="_blank"
						rel="noopener"
					>
						<v-icon name="open_in_new" left small aria-hidden="true" />{{ ui('interface.open_new_tab') }}
					</a>
				</div>
				<div class="dialog-actions">
					<v-button
						v-if="compactLayout"
						ref="sidebarToggle"
						class="sidebar-toggle"
						icon
						small
						secondary
						:title="ui('interface.more_actions')"
						@click="toggleSidebar"
					>
						<v-icon name="more_horiz" small aria-hidden="true" />
						<span class="visually-hidden">{{ ui('interface.more_actions') }}</span>
					</v-button>
				</div>
			</div>
			<div v-if="previewOpen" ref="previewStage" class="preview-stage">
				<p v-if="renderError" class="preview-error" role="alert">{{ renderError }}</p>
				<p v-else-if="!hasDocument" class="preview-loading" role="status">{{ ui('interface.loading_preview') }}</p>
				<div v-if="hasDocument" class="preview-canvas">
					<div class="preview-sheet-frame" :style="previewFrameStyle">
						<canvas ref="previewCanvas" aria-hidden="true"></canvas>
						<div ref="textLayer" class="textLayer"></div>
					</div>
				</div>
			</div>
		</dialog>
	</div>
</template>

<script lang="ts">
import { useApi, useCollection, useStores } from '@directus/extensions-sdk';
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, useId, watch, watchEffect } from 'vue';
import {
	clampPage,
	computePreviewScale,
	isReadyForRecordActions,
	ItemActionError,
	nextRotation,
	PREVIEW_MAX_ZOOM,
	PREVIEW_MIN_ZOOM,
	previewZoomPercent,
	requestItemDocument,
	stepPreviewZoom,
	suggestedFilename,
	notifyToast,
} from './actions.ts';
import { openPdf } from './pdf-renderer.ts';
import './pdf-text-layer.css';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';
import { collectionActionHintKey, collectionActionState } from '../shared/collection-actions.ts';
import type { ApiClient, ItemAction, StoresLike } from './actions.ts';
import type { PreviewFitMode, PreviewRotation } from './actions.ts';

type PdfPreviewEngine = Awaited<ReturnType<typeof openPdf>>;

/**
 * The item actions interface (S2, S3, S22, S51).
 *
 * Everything it displays comes from the host context — the collection and primary key —
 * plus the authenticated endpoints. Nothing here writes a record or field configuration:
 * the template comes from the collection configuration and the server resolves it.
 *
 * The preview dialog renders the generated PDF in one canvas with a selectable text
 * layer through the local PDF.js engine (S51); the server HTML preview route stays
 * available to API clients and is not embedded here.
 */
export default defineComponent({
	props: {
		collection: { type: String, required: true },
		primaryKey: { type: [String, Number], default: null },
	},
	setup(props) {
		const api = useApi();
		const stores = useStores() as unknown as StoresLike;
		const instanceId = `pdf-studio-${useId().replace(/:/g, '-')}`;
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
		const loading = ref(false);
		const status = ref('');
		const error = ref('');
		const previewUrl = ref('');
		const previewFilename = ref('document.pdf');
		const previewOpen = ref(false);
		const previewFrameStyle = ref<Record<string, string>>({});
		const previewStage = ref<HTMLDivElement | null>(null);
		const previewCanvas = ref<HTMLCanvasElement | null>(null);
		const textLayer = ref<HTMLElement | null>(null);
		const dialog = ref<HTMLDialogElement | null>(null);
		const pageCount = ref(0);
		const pageNumber = ref(1);
		const rotation = ref<PreviewRotation>(0);
		const fitMode = ref<PreviewFitMode>('page');
		const zoom = ref(1);
		const viewScale = ref(0);
		const renderError = ref('');
		const ready = computed(() => isReadyForRecordActions(props.collection, props.primaryKey));
		// The collection's own metadata decides whether the actions are offered (S3). The store
		// is reactive, so a saved toggle or assignment applies without reloading Studio.
		const { info: collectionInfo } = useCollection(computed(() => props.collection));
		const actionState = computed(() => collectionActionState(collectionInfo.value?.meta));
		const actionsAvailable = computed(() => actionState.value === 'enabled');
		const unavailableHint = computed(() => {
			const key = collectionActionHintKey(actionState.value);

			return key === null ? '' : ui(key);
		});
		const dialogTitle = ui('interface.dialog_preview_title');
		const closeLabel = ui('interface.close_preview');
		const sidebarId = `${instanceId}-preview-sidebar`;
		/** True while the viewport uses the compact phone layout (S52), matching the CSS breakpoint. */
		const compactQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
			? window.matchMedia('(max-width: 700px)')
			: null;
		const compactLayout = ref(compactQuery?.matches ?? false);
		/** The compact sidebar starts collapsed on every open; nothing is stored (S52). */
		const sidebarOpen = ref(false);
		const sidebarToggle = ref<unknown>(null);
		const sidebarFitPage = ref<unknown>(null);
		const hasDocument = computed(() => pageCount.value > 0);
		const canGoPrev = computed(() => pageNumber.value > 1);
		const canGoNext = computed(() => hasDocument.value && pageNumber.value < pageCount.value);
		const canZoomIn = computed(() => zoom.value < PREVIEW_MAX_ZOOM);
		const canZoomOut = computed(() => zoom.value > PREVIEW_MIN_ZOOM);
		const zoomPercent = computed(() => previewZoomPercent(hasDocument.value && viewScale.value > 0 ? viewScale.value : 1));

		/** The page box in CSS pixels at scale 1 for the current rotation. */
		let pageSize = { width: 0, height: 0 };
		/** The active engine, replaced on every open and destroyed on close or unmount. */
		let pdfEngine: PdfPreviewEngine | null = null;
		/** One object URL per open preview, shared by the new tab and the dialog download. */
		let previewObjectUrl: string | null = null;
		let stageObserver: ResizeObserver | null = null;
		let renderFrame: number | null = null;
		/** Incremented on every open/close so a late open cannot resurrect a closed dialog. */
		let previewRequestId = 0;
		/** Incremented on every action run, record change or unmount so late outcomes are ignored. */
		let actionRequestId = 0;
		/** Incremented on every render so a late layout or paint from an older render is dropped. */
		let renderToken = 0;

		function stageBox(): { width: number; height: number } {
			const stage = previewStage.value;

			if (!stage) return { width: 0, height: 0 };

			const style = getComputedStyle(stage);
			const box = stage.getBoundingClientRect();

			return {
				// Width fit may need a vertical scrollbar. ResizeObserver reports its arrival.
				width: fitMode.value === 'width'
					? stage.clientWidth
					: box.width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
				height: box.height - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth),
			};
		}

		/**
		 * Sizes the sheet frame from the measured stage box and the cached page box (S51).
		 *
		 * The canvas is painted at exactly this CSS scale, so the frame reserves the rendered
		 * page and the stage scrolls/pans it when zoomed past the viewport.
		 */
		function updatePreviewLayout(): void {
			if (!hasDocument.value || pageSize.width <= 0 || pageSize.height <= 0) return;

			const box = stageBox();
			if (box.width <= 0 || box.height <= 0) return;

			const scale = computePreviewScale({
				fitMode: fitMode.value,
				pageWidth: pageSize.width,
				pageHeight: pageSize.height,
				stageWidth: box.width,
				stageHeight: box.height,
				zoom: zoom.value,
			});

			if (!(scale > 0)) return;

			viewScale.value = scale;
			previewFrameStyle.value = {
				width: `${pageSize.width * scale}px`,
				height: `${pageSize.height * scale}px`,
			};
		}

		function resetStageScroll(): void {
			const stage = previewStage.value;

			if (!stage) return;

			stage.scrollLeft = 0;
			stage.scrollTop = 0;
		}

		function applyZoom(next: number): void {
			zoom.value = next;
			updatePreviewLayout();
			scheduleRender();
		}

		function zoomIn(): void {
			applyZoom(stepPreviewZoom(zoom.value, 1));
		}

		function zoomOut(): void {
			applyZoom(stepPreviewZoom(zoom.value, -1));
		}

		function fitPage(): void {
			fitMode.value = 'page';
			zoom.value = 1;
			updatePreviewLayout();
			resetStageScroll();
			scheduleRender();
		}

		function fitWidth(): void {
			fitMode.value = 'width';
			zoom.value = 1;
			updatePreviewLayout();
			resetStageScroll();
			scheduleRender();
		}

		function rotatePage(): void {
			rotation.value = nextRotation(rotation.value);
			updatePreviewLayout();
			scheduleRender();
		}

		function goToPage(page: number): void {
			const next = clampPage(page, pageCount.value);
			if (next === pageNumber.value) return;

			pageNumber.value = next;
			resetStageScroll();
			scheduleRender();
		}

		function previousPage(): void {
			goToPage(pageNumber.value - 1);
		}

		function nextPage(): void {
			goToPage(pageNumber.value + 1);
		}

		function cancelScheduledRender(): void {
			if (renderFrame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(renderFrame);

			renderFrame = null;
		}

		/** Coalesces resize and control changes into at most one render per animation frame. */
		function scheduleRender(): void {
			if (!previewOpen.value || !pdfEngine) return;

			cancelScheduledRender();

			if (typeof requestAnimationFrame !== 'function') {
				void renderCurrentPage();

				return;
			}

			renderFrame = requestAnimationFrame(() => {
				renderFrame = null;
				void renderCurrentPage();
			});
		}

		/**
		 * Renders the current page at the current rotation and scale (S51).
		 *
		 * The engine owns pixel density, text-layer CSS and cancellation; this component
		 * only drops results from a render that is no longer current (page, zoom, close,
		 * reopen or unmount raced it).
		 */
		async function renderCurrentPage(): Promise<void> {
			const engine = pdfEngine;
			const canvas = previewCanvas.value;
			const textLayerElement = textLayer.value;

			if (!engine || !canvas || !textLayerElement || !hasDocument.value) return;

			const token = ++renderToken;
			const page = clampPage(pageNumber.value, pageCount.value);
			const turn = rotation.value;

			renderError.value = '';

			try {
				const size = await engine.size(page, turn);
				if (token !== renderToken || engine !== pdfEngine) return;

				pageSize = { width: size.width, height: size.height };
				updatePreviewLayout();
				const scale = viewScale.value;
				if (!(scale > 0)) return;

				await engine.render(page, turn, scale, canvas, textLayerElement);
				if (token !== renderToken || engine !== pdfEngine) return;

				renderError.value = '';
			} catch {
				if (token !== renderToken || engine !== pdfEngine) return;

				renderError.value = ui('interface.preview_render_failed');
			}
		}

		function observePreviewStage(): void {
			stageObserver?.disconnect();
			stageObserver = null;

			if (!previewStage.value || typeof ResizeObserver === 'undefined') return;

			stageObserver = new ResizeObserver(() => {
				updatePreviewLayout();
				scheduleRender();
			});
			stageObserver.observe(previewStage.value);
		}

		function handleWindowResize(): void {
			if (!previewOpen.value) return;

			updatePreviewLayout();
			scheduleRender();
		}

		/** Opens the dialog on a generated PDF blob and renders its first page (S51). */
		async function openPreviewDialog(blob: Blob, filename: string): Promise<void> {
			const requestId = ++previewRequestId;

			await destroyPreviewEngine();
			if (requestId !== previewRequestId) return;
			releasePreviewUrl();
			renderError.value = '';
			sidebarOpen.value = false;
			pageCount.value = 0;
			pageNumber.value = 1;
			rotation.value = 0;
			fitMode.value = 'page';
			zoom.value = 1;
			viewScale.value = 0;
			pageSize = { width: 0, height: 0 };
			previewFrameStyle.value = {};
			previewFilename.value = filename;
			const objectUrl = URL.createObjectURL(blob);
			previewObjectUrl = objectUrl;
			previewUrl.value = objectUrl;
			previewOpen.value = true;
			await nextTick();
			if (requestId !== previewRequestId) return;
			const element = dialog.value;
			if (element && !element.open) element.showModal();
			await nextTick();
			if (requestId !== previewRequestId) return;
			observePreviewStage();

			try {
				const engine = await openPdf(blob);
				if (requestId !== previewRequestId || !previewOpen.value) {
					try { await engine.destroy(); } catch { /* The preview was already closed. */ }

					return;
				}
				pdfEngine = engine;
				pageCount.value = Math.max(0, Math.floor(engine.pageCount));
				pageNumber.value = clampPage(1, pageCount.value);
				if (!hasDocument.value) {
					renderError.value = ui('interface.preview_render_failed');

					return;
				}
				// The canvas and text layer mount only after pageCount becomes positive.
				await nextTick();
				if (requestId !== previewRequestId) return;
				await renderCurrentPage();
			} catch {
				if (requestId !== previewRequestId) return;

				renderError.value = ui('interface.preview_render_failed');
			}
		}

		function triggerDownload(url: string, filename: string): void {
			const link = document.createElement('a');
			link.href = url;
			link.download = filename;
			document.body.appendChild(link);
			link.click();
			link.remove();
		}

		/** Downloads the same blob the dialog is previewing, under the endpoint's filename. */
		function downloadPreview(): void {
			const url = previewUrl.value;
			if (url === '' || !actionsAvailable.value) return;

			const filename = previewFilename.value;
			notifyToast(stores, 'PDF Studio', ui('interface.downloaded', { filename }), 'success');
			triggerDownload(url, filename);
		}

		onMounted(() => {
			window.addEventListener('resize', handleWindowResize);
			compactQuery?.addEventListener('change', handleCompactChange);
		});

		onBeforeUnmount(() => {
			previewRequestId++;
			actionRequestId += 1;
			window.removeEventListener('resize', handleWindowResize);
			compactQuery?.removeEventListener('change', handleCompactChange);
			previewOpen.value = false;
			sidebarOpen.value = false;
			void destroyPreviewEngine();
			releasePreviewUrl();
		});

		function releasePreviewUrl(): void {
			if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
			previewObjectUrl = null;
			previewUrl.value = '';
		}

		/** Stops pending renders and destroys the active engine; safe to call repeatedly. */
		async function destroyPreviewEngine(): Promise<void> {
			renderToken++;
			cancelScheduledRender();
			stageObserver?.disconnect();
			stageObserver = null;
			const engine = pdfEngine;
			pdfEngine = null;
			if (!engine) return;
			try { await engine.destroy(); } catch { /* Best effort: the dialog is closing. */ }
		}

		/** Native dialog close (button, Escape or `close()`): release the renderer and blob URL. */
		function closePreview(): void {
			const element = dialog.value;
			if (element?.open) element.close();
			previewRequestId++;
			previewOpen.value = false;
			sidebarOpen.value = false;
			pageCount.value = 0;
			pageNumber.value = 1;
			rotation.value = 0;
			fitMode.value = 'page';
			zoom.value = 1;
			viewScale.value = 0;
			pageSize = { width: 0, height: 0 };
			previewFrameStyle.value = {};
			renderError.value = '';
			void destroyPreviewEngine();
			releasePreviewUrl();
		}

		function closeDialog(): void {
			const element = dialog.value;
			if (!element) return;

			if (element.open) element.close();
			else closePreview();
		}

		/** The real `<button>` a `v-button` renders; the wrapper itself is not focusable. */
		function buttonFromHost(host: unknown): HTMLButtonElement | null {
			const element = host instanceof HTMLElement ? host : ((host as { $el?: unknown } | null)?.$el ?? null);

			if (!(element instanceof HTMLElement)) return null;
			if (element instanceof HTMLButtonElement) return element;

			return element.querySelector('button');
		}

		function focusControl(host: unknown): void {
			buttonFromHost(host)?.focus();
		}

		/** Reflects the disclosure state on the real toggle button (S52). */
		watchEffect(() => {
			const button = buttonFromHost(sidebarToggle.value);
			if (!button || !compactLayout.value) return;

			button.setAttribute('aria-expanded', sidebarOpen.value ? 'true' : 'false');
			button.setAttribute('aria-controls', sidebarId);
		});

		/** A layout switch never leaves the compact sidebar open or remembered. */
		watch(compactLayout, () => {
			sidebarOpen.value = false;
		});

		/** Opens or closes the compact preview sidebar, moving focus with it (S52). */
		function toggleSidebar(): void {
			if (!compactLayout.value) return;

			if (sidebarOpen.value) {
				closeSidebar();
				return;
			}

			sidebarOpen.value = true;
			void nextTick(() => focusControl(sidebarFitPage.value));
		}

		/** Collapses the compact drawer and returns focus to its toolbar toggle. */
		function closeSidebar(): void {
			if (!sidebarOpen.value) return;

			sidebarOpen.value = false;
			void nextTick(() => focusControl(sidebarToggle.value));
		}

		/**
		 * Escape closes the open drawer first and the dialog only on a second press (S54).
		 *
		 * Studio prevents Escape's default at the window level, so the native dialog close
		 * request never arrives; the preview therefore handles the key itself.
		 */
		function handleDialogKeydown(event: KeyboardEvent): void {
			if (event.key !== 'Escape') return;

			event.preventDefault();
			event.stopPropagation();

			if (compactLayout.value && sidebarOpen.value) {
				closeSidebar();
				return;
			}

			closeDialog();
		}

		function handleCompactChange(event: MediaQueryListEvent): void {
			compactLayout.value = event.matches;
		}

		// A different record invalidates any in-flight action and clears its busy state so a
		// late result or finally from the previous record cannot win over the new one.
		watch(
			() => [props.collection, props.primaryKey] as const,
			() => {
				actionRequestId += 1;
				closePreview();
				loading.value = false;
				status.value = '';
				error.value = '';
			},
			{ flush: 'sync' },
		);

		async function run(action: ItemAction): Promise<void> {
			if (!ready.value || !actionsAvailable.value || loading.value) return;
			const requestId = ++actionRequestId;
			loading.value = true;
			error.value = '';
			status.value = action === 'preview' ? ui('interface.loading_preview') : ui('interface.generating_pdf');
			if (action === 'download') notifyToast(stores, 'PDF Studio', ui('interface.generating_pdf'), 'warning');

			try {
				// Both Studio buttons read the generated PDF blob; the server HTML preview
				// route stays available to API clients and is not embedded in the dialog.
				const result = await requestItemDocument(api as unknown as ApiClient, {
					collection: props.collection,
					id: String(props.primaryKey),
					action: 'download',
					locale,
				});
				if (requestId !== actionRequestId) return;

				if (action === 'preview') {
					const filename = filenameToast(result);
					await openPreviewDialog(result.response?.data as Blob, filename);
				} else {
					const filename = filenameToast(result);
					notifyToast(stores, 'PDF Studio', ui('interface.downloaded', { filename }), 'success');
					const objectUrl = URL.createObjectURL(result.response?.data as Blob);
					triggerDownload(objectUrl, filename);
					window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
				}
			} catch (cause) {
				if (requestId !== actionRequestId) return;
				error.value = messageFor(cause, action);
				notifyToast(stores, 'PDF Studio', error.value, 'error');
			} finally {
				if (requestId === actionRequestId) {
					loading.value = false;
					status.value = '';
				}
			}
		}

		/** The downloaded document's name, for the success toast (S42). */
		function filenameToast(result: { response?: { headers?: Record<string, string> } }): string {
			return suggestedFilename(result.response?.headers?.['content-disposition'] ?? null);
		}

		/** One failure, one sentence: the server's own localized message or the generic fallback, plus the refresh hint for a 404 (S3, S22). */
		function messageFor(cause: unknown, action: ItemAction): string {
			if (cause instanceof ItemActionError) {
				if (cause.reason === 'unsaved') return ui('interface.save_first');

				const fallback = action === 'preview'
					? ui('interface.preview_failed')
					: ui('interface.download_failed');
				const base = cause.serverMessage ?? fallback;

				return cause.status === 404 ? `${base} ${ui('interface.refresh_advisory')}` : base;
			}

			return ui('interface.generic_failed');
		}

		return {
			instanceId,
			loading,
			status,
			error,
			previewUrl,
			previewOpen,
			previewStage,
			previewCanvas,
			textLayer,
			previewFrameStyle,
			dialog,
			dialogTitle,
			closeLabel,
			sidebarId,
			compactLayout,
			sidebarOpen,
			sidebarToggle,
			sidebarFitPage,
			toggleSidebar,
			closeSidebar,
			handleDialogKeydown,
			pageCount,
			pageNumber,
			zoomPercent,
			hasDocument,
			canGoPrev,
			canGoNext,
			canZoomIn,
			canZoomOut,
			renderError,
			previousPage,
			nextPage,
			zoomIn,
			zoomOut,
			fitPage,
			fitWidth,
			rotatePage,
			downloadPreview,
			closeDialog,
			closePreview,
			ready,
			actionsAvailable,
			unavailableHint,
			ui,
			run,
		};
	},
});
</script>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.625rem; color: var(--theme--foreground, #18202a); }
.actions p { flex-basis: 100%; margin: 0; }
.hint { color: var(--theme--foreground-subdued, #596579); }
.visually-hidden { position: absolute; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
dialog { inset: 0; margin: auto; width: 96%; height: 94vh; max-width: 100%; max-height: 100dvh; box-sizing: border-box; border: 0; border-radius: var(--theme--border-radius, 8px); background: var(--theme--background, #fff); color: var(--theme--foreground, #18202a); padding: clamp(0.625rem, 2vw, 1.25rem); }
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: rgb(0 0 0 / 0.55); }
.dialog-header { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin: 0 0 0.5rem; }
dialog h2 { margin: 0; font-size: clamp(1rem, 2.2vw, 1.25rem); }
.dialog-toolbar { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; }
.preview-pages, .preview-zoom, .preview-sidebar { display: flex; align-items: center; flex-wrap: wrap; gap: 0.375rem; }
.page-indicator { display: inline-flex; align-items: baseline; gap: 0.25rem; min-inline-size: 2.5rem; justify-content: center; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.zoom-level { min-inline-size: 3.25rem; text-align: center; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.dialog-actions { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-inline-start: auto; }
/* The new-tab control stays a real link (S17) drawn with the outlined Directus button variant. */
a.open-tab { display: inline-flex; align-items: center; justify-content: center; min-block-size: var(--button-height-sm, 2rem); padding: 0 1rem; border: var(--theme--border-width, 1px) solid var(--theme--primary, #6644ff); border-radius: var(--theme--border-radius, 6px); background: transparent; color: var(--theme--primary, #6644ff); font-size: 0.8125rem; font-weight: 600; line-height: 1.4286; text-decoration: none; transition: var(--fast, 150ms) var(--transition, ease); }
a.open-tab:hover { background: var(--theme--primary, #6644ff); color: var(--theme--primary-foreground, #fff); }
.preview-stage { flex: 1 1 auto; min-height: 0; margin-top: 0.75rem; overflow: auto; background: #525659; border: 1px solid var(--theme--border-color, #ccc); }
.preview-canvas { display: flex; align-items: center; justify-content: center; width: max-content; min-width: 100%; height: max-content; min-height: 100%; box-sizing: border-box; }
.preview-sheet-frame { position: relative; flex: 0 0 auto; overflow: clip; background: #fff; }
.preview-sheet-frame canvas { display: block; width: 100%; height: 100%; }
.preview-sheet-frame .textLayer { position: absolute; inset: 0; overflow: clip; user-select: text; -webkit-user-select: text; }
.preview-loading { margin: 0; padding: 1rem; text-align: center; color: #fff; }
.preview-error { max-width: 32rem; margin: 1rem auto; padding: 0.75rem 1rem; border-radius: var(--theme--border-radius, 6px); background: var(--theme--background, #fff); color: var(--theme--danger, #b3261e); text-align: center; }

@media (max-width: 700px) {
	dialog { width: 100%; height: 100vh; height: 100dvh; max-width: 100%; max-height: 100dvh; border-radius: 0; padding: 0.5rem 0.625rem; }
	dialog[open] {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-rows: auto auto auto minmax(0, 1fr);
		grid-template-areas: "head head" "pages actions" "zoom zoom" "stage stage";
		column-gap: 0;
		row-gap: 0.375rem;
	}
	.dialog-header { grid-area: head; margin: 0; }
	dialog h2 { font-size: 1rem; }
	/* The toolbar flattens into the dialog grid so the drawer can overlay the stage area. */
	.dialog-toolbar { display: contents; }
	.preview-pages { grid-area: pages; min-inline-size: 0; gap: 0.25rem; }
	.preview-zoom { grid-area: zoom; min-inline-size: 0; gap: 0.25rem; }
	.dialog-actions { grid-area: actions; margin-inline-start: 0; justify-content: flex-end; gap: 0.375rem; }
	/* The Directus overlay is the drawer's local backdrop: absolute over the stage box only. */
	.preview-drawer-overlay { grid-area: stage; }
	/* The drawer floats over the right side of the stage and never changes the page layout (S54). */
	.preview-sidebar {
		position: absolute;
		grid-area: stage;
		inset-block: 0;
		inset-inline-end: 0;
		z-index: 2;
		inline-size: min(12rem, 62vw);
		flex-direction: column;
		flex-wrap: nowrap;
		align-items: stretch;
		gap: 0.375rem;
		min-block-size: 0;
		padding: 0.375rem;
		border-inline-start: 1px solid var(--theme--border-color, #e4eaf1);
		background: var(--theme--background, #fff);
		box-shadow: -0.5rem 0 1.25rem rgb(0 0 0 / 0.18);
		overflow-y: auto;
		box-sizing: border-box;
		--v-button-width: 100%;
	}
	.preview-sidebar[hidden] { display: none; }
	.preview-sidebar .sidebar-action { display: flex; inline-size: 100%; }
	.preview-sidebar a.open-tab { white-space: normal; text-align: start; padding-inline: 0.5rem; }
	/* Narrow sidebar buttons wrap their label instead of clipping it at 320 px. */
	.preview-sidebar :deep(button.button) { padding-inline: 0.5rem; block-size: auto; min-block-size: var(--button-height-sm, 2rem); padding-block: 0.25rem; }
	.preview-sidebar :deep(.content) { white-space: normal; text-align: start; }
	/* On phones Close stays a square icon button; its label remains the accessible name. */
	.dialog-close .button-label { position: absolute; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
	.preview-stage { grid-area: stage; min-inline-size: 0; margin-top: 0; }
}

@media (max-height: 560px) {
	dialog { width: 100%; height: 100vh; height: 100dvh; max-width: 100%; max-height: 100dvh; border-radius: 0; padding: 0.375rem 0.5rem; }
	.dialog-header { margin-bottom: 0.25rem; }
	dialog h2 { font-size: 0.9375rem; }
	.preview-stage { margin-top: 0.375rem; }
}
</style>
