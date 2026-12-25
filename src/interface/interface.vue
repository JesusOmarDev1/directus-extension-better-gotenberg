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
		<v-button v-if="ready && unavailableHint && admin" class="configure-collection" small secondary :to="configurationLink">
			{{ ui('failure.configure_collection') }}
		</v-button>
		<p v-if="loading" role="status">{{ status }}</p>
		<p v-if="error" role="alert">{{ error }}</p>
		<dialog
			ref="dialog"
			class="preview-dialog"
			:aria-label="dialogTitle"
			@close="closePreview"
			@keydown="handleDialogKeydown"
		>
			<div class="dialog-bar">
				<v-button
					v-if="compactLayout"
					class="rail-toggle"
					icon
					small
					secondary
					:title="ui('interface.show_thumbnails')"
					@click="toggleRail"
				>
					<v-icon name="view_sidebar" small aria-hidden="true" />
					<span class="visually-hidden">{{ ui('interface.show_thumbnails') }}</span>
				</v-button>
				<h2 class="dialog-title">{{ previewFilename || dialogTitle }}</h2>
				<div class="bar-actions">
					<v-button
						class="find-toggle"
						icon
						small
						secondary
						:disabled="!hasDocument"
						:title="ui('interface.search')"
						@click="openSearch"
					>
						<v-icon name="search" small aria-hidden="true" />
						<span class="visually-hidden">{{ ui('interface.search') }}</span>
					</v-button>
					<v-button
						class="rotate-page"
						small
						secondary
						:disabled="!hasDocument"
						:title="ui('interface.rotate_page')"
						@click="rotatePage"
					>
						<v-icon name="rotate_90_degrees_cw" small aria-hidden="true" />
						<span class="control-label">{{ ui('interface.rotate_page') }}</span>
					</v-button>
					<v-button
						v-if="openableInTab"
						class="open-tab"
						small
						outlined
						:href="previewUrl"
						:title="ui('interface.open_new_tab')"
					>
						<v-icon name="open_in_new" small aria-hidden="true" />
						<span class="control-label">{{ ui('interface.open_new_tab') }}</span>
					</v-button>
					<v-button
						class="preview-download"
						:disabled="!previewUrl || !actionsAvailable"
						@click="downloadPreview"
					>
						<v-icon name="download" left small aria-hidden="true" />
						<span>{{ ui('interface.download') }}</span>
					</v-button>
				</div>
				<v-button
					class="dialog-close"
					icon
					small
					secondary
					:title="ui('interface.close_preview')"
					@click="closeDialog"
				>
					<v-icon name="close" small aria-hidden="true" />
					<span class="visually-hidden">{{ ui('interface.close_preview') }}</span>
				</v-button>
			</div>
			<div class="preview-body">
				<nav v-if="hasDocument" ref="previewRail" class="preview-rail" :hidden="compactLayout && !railOpen" :aria-label="ui('interface.thumbnails')">
					<button
						v-for="page in pages"
						:key="`thumb-${page}`"
						:ref="(element) => setThumbElement(page, element)"
						type="button"
						class="rail-thumb"
						:data-page="page"
						:aria-label="ui('interface.go_to_page', { page })"
						:aria-current="pageNumber === page ? 'true' : null"
						@click="goToPage(page)"
					>
						<span class="rail-thumb-frame" :style="thumbFrameStyle(page)">
							<canvas :ref="(element) => setThumbCanvas(page, element)" aria-hidden="true"></canvas>
						</span>
						<span class="rail-thumb-number">{{ page }}</span>
					</button>
				</nav>
				<div class="preview-stage-wrap">
					<div
						ref="previewStage"
						class="preview-stage"
						tabindex="0"
						role="region"
						:aria-label="ui('interface.preview_document')"
						@scroll.passive="handleStageScroll"
					>
						<div v-if="hasDocument" ref="previewPages" class="preview-pages" :class="{ searching: searchOpen }">
							<article
								v-for="page in pages"
								:key="`sheet-${page}`"
								:ref="(element) => setSheetElement(page, element)"
								class="preview-sheet"
								:data-page="page"
								:aria-label="ui('interface.page_label', { page, count: pageCount })"
							>
								<div class="preview-sheet-frame" :style="sheetFrameStyle(page)">
									<canvas :ref="(element) => setSheetCanvas(page, element)" aria-hidden="true"></canvas>
									<div :ref="(element) => setSheetTextLayer(page, element)" class="textLayer"></div>
								</div>
							</article>
						</div>
					</div>
					<div v-if="searchOpen && hasDocument" ref="findBar" class="preview-find" role="search">
						<div class="find-row">
							<v-input
								class="find-input"
								:model-value="searchQuery"
								:placeholder="ui('interface.search_placeholder')"
								:aria-label="ui('interface.search_placeholder')"
								:disabled="searchState === 'no_text'"
								enterkeyhint="search"
								@update:model-value="setSearchQuery"
							>
								<template #prepend><v-icon name="search" small aria-hidden="true" /></template>
								<template #append><span class="find-count" aria-live="polite">{{ searchCount }}</span></template>
							</v-input>
							<v-button
								class="find-prev"
								icon
								small
								secondary
								:disabled="matches.length === 0"
								:title="ui('interface.search_previous')"
								@click="stepMatch(-1)"
							>
								<v-icon name="expand_less" small aria-hidden="true" />
								<span class="visually-hidden">{{ ui('interface.search_previous') }}</span>
							</v-button>
							<v-button
								class="find-next"
								icon
								small
								secondary
								:disabled="matches.length === 0"
								:title="ui('interface.search_next')"
								@click="stepMatch(1)"
							>
								<v-icon name="expand_more" small aria-hidden="true" />
								<span class="visually-hidden">{{ ui('interface.search_next') }}</span>
							</v-button>
							<v-button
								class="find-close"
								icon
								small
								secondary
								:title="ui('interface.search_close')"
								@click="closeSearch"
							>
								<v-icon name="close" small aria-hidden="true" />
								<span class="visually-hidden">{{ ui('interface.search_close') }}</span>
							</v-button>
						</div>
						<v-progress-linear indeterminate v-if="searchState === 'reading'" />
						<p v-if="searchNote" class="find-note" role="status">{{ searchNote }}</p>
					</div>
					<div v-if="!hasDocument && !previewError" class="preview-message preview-loading" role="status">
						<div class="preview-skeleton" aria-hidden="true">
							<i class="skeleton-title" style="--step: 0"></i>
							<i class="skeleton-meta" style="--step: 1"></i>
							<i style="--step: 3"></i>
							<i style="--step: 4"></i>
							<i class="skeleton-short" style="--step: 5"></i>
							<div class="skeleton-table">
								<i class="skeleton-head" style="--step: 7"></i>
								<i style="--step: 8"></i>
								<i style="--step: 9"></i>
								<i style="--step: 10"></i>
							</div>
							<i style="--step: 12"></i>
							<i class="skeleton-short" style="--step: 13"></i>
						</div>
						<p>{{ ui('interface.preview_generating') }}</p>
					</div>
					<div v-if="previewError" class="preview-message preview-error" :class="{ 'preview-error-page': hasDocument }" role="alert">
						<failure-state
							v-if="failure"
							:failure="failure"
							:message="previewError"
							:collection="collection"
							:ids="[String(primaryKey)]"
							:template-id="templateId"
							retry-class="preview-retry"
							@retry="retryPreview"
						/>
						<div v-else class="preview-card">
							<strong>{{ previewError }}</strong>
							<v-button class="preview-retry" @click="retryPreview">
								<v-icon name="refresh" left small aria-hidden="true" />{{ ui('interface.retry') }}
							</v-button>
						</div>
					</div>
					<div v-if="hasDocument" class="preview-dock">
						<div class="dock-group" role="group" :aria-label="ui('interface.preview_pages')">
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
							<span class="page-indicator" aria-live="polite">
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
						<div class="dock-group" role="group" :aria-label="ui('interface.preview_zoom')">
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
						</div>
						<div class="dock-fit">
							<div class="fit-segment" role="group" :aria-label="ui('interface.preview_fit')">
								<v-radio
									class="fit-button fit-page zoom-fit"
									value="page"
									:model-value="fitMode"
									:disabled="!hasDocument"
									:aria-label="ui('interface.fit_page')"
									@update:model-value="setFitMode('page')"
								>
									<template #label>
										<span class="fit-label fit-label-full" aria-hidden="true">{{ ui('interface.fit_page') }}</span>
										<span class="fit-label fit-label-short" aria-hidden="true">{{ ui('interface.fit_page_short') }}</span>
									</template>
								</v-radio>
								<v-radio
									class="fit-button fit-width"
									value="width"
									:model-value="fitMode"
									:disabled="!hasDocument"
									:aria-label="ui('interface.fit_width')"
									@update:model-value="setFitMode('width')"
								>
									<template #label>
										<span class="fit-label fit-label-full" aria-hidden="true">{{ ui('interface.fit_width') }}</span>
										<span class="fit-label fit-label-short" aria-hidden="true">{{ ui('interface.fit_width_short') }}</span>
									</template>
								</v-radio>
							</div>
						</div>
					</div>
				</div>
			</div>
		</dialog>
	</div>
</template>

<script lang="ts">
import { useApi, useCollection, useStores } from '@directus/extensions-sdk';
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
	clampPage,
	computePreviewScale,
	isReadyForRecordActions,
	ItemActionError,
	nextRotation,
	canOpenInTab,
	notifyToast,
	PREVIEW_MAX_ZOOM,
	PREVIEW_MIN_ZOOM,
	previewPageFromScroll,
	previewShortcut,
	previewStageBox,
	previewZoomPercent,
	releasePageCanvas,
	requestItemDocument,
	stepPreviewZoom,
	suggestedFilename,
} from './actions.ts';
import './pdf-text-layer.css';
import FailureState from '../shared/failure-state.vue';
import { collectionConfigurationPath, isAdminUser, readApiFailure } from '../shared/failure.ts';
import type { ApiFailure, FailureStores } from '../shared/failure.ts';
import { findMatches, highlightMatches, readSearchPages } from './search.ts';
import type { SearchMatch, TextItem } from './search.ts';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';
import { COLLECTION_TEMPLATE_FIELD, collectionActionHintKey, collectionActionState } from '../shared/collection-actions.ts';
import type { ApiClient, ItemAction, PreviewFitMode, PreviewRotation, StoresLike } from './actions.ts';
import type { PdfPageSize, PdfRenderer } from './pdf-renderer.ts';

type PdfPreviewEngine = PdfRenderer;

/** The rail thumbnail width in CSS pixels; the page keeps its own aspect ratio (S3). */
const RAIL_THUMB_WIDTH = 66;
/** How far outside the stage a sheet may sit and still be rendered ahead of the scroll (S4). */
const LAZY_MARGIN_PX = 400;
/** The rail renders its thumbnails a little before they scroll into its own box (S4). */
const LAZY_THUMB_MARGIN_PX = 200;

/**
 * The item actions interface (S2, S3, S22, S51, S1-S7 of the thumbnail preview).
 *
 * Everything it displays comes from the host context — the collection and primary key —
 * plus the authenticated endpoints. Nothing here writes a record or field configuration:
 * the template comes from the collection configuration and the server resolves it.
 *
 * The preview dialog opens at once on a skeleton, then renders the generated PDF through
 * the local PDF.js engine (S51): every page is its own sheet in one continuous scroll with
 * a selectable text layer, the left rail mirrors the pages as thumbnails, and a floating
 * dock carries page navigation, zoom and the Page|Width fit switch. Sheets and thumbnails
 * render only as they approach the viewport, so long documents stay usable.
 */
export default defineComponent({
	components: { FailureState },
	props: {
		collection: { type: String, required: true },
		primaryKey: { type: [String, Number], default: null },
	},
	setup(props) {
		const api = useApi();
		const stores = useStores() as unknown as StoresLike;
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
		const loading = ref(false);
		const status = ref('');
		const error = ref('');
		const previewUrl = ref('');
		const openableInTab = ref(false);
		const previewFilename = ref('');
		const previewOpen = ref(false);
		const previewError = ref('');
		/** The endpoint's structured failure behind `previewError`; `null` for a local render failure. */
		const failure = shallowRef<ApiFailure | null>(null);
		const dialog = ref<HTMLDialogElement | null>(null);
		const previewStage = ref<HTMLElement | null>(null);
		const previewPages = ref<HTMLElement | null>(null);
		const previewRail = ref<HTMLElement | null>(null);
		const pageCount = ref(0);
		const pageNumber = ref(1);
		const rotation = ref<PreviewRotation>(0);
		const fitMode = ref<PreviewFitMode>('page');
		const zoom = ref(1);
		const stageBox = ref({ width: 0, height: 0 });
		const pageSizes = ref<PdfPageSize[]>([]);
		const railOpen = ref(false);
		const findBar = ref<HTMLElement | null>(null);
		const searchOpen = ref(false);
		const searchQuery = ref('');
		/** The text of every page once it has been read; `null` until then. */
		const searchPages = shallowRef<TextItem[][] | null>(null);
		const searchReading = ref(false);
		const searchFailed = ref(false);
		/** True when the document holds more text than a search keeps (S24). */
		const searchTruncated = ref(false);
		const matches = shallowRef<SearchMatch[]>([]);
		const matchIndex = ref(0);
		/** Set while the stage still has to scroll to the current match, painted or not. */
		let revealPending = false;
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
		const admin = computed(() => isAdminUser(stores as FailureStores));
		const configurationLink = computed(() => collectionConfigurationPath(props.collection));
		const templateId = computed(() => (collectionInfo.value?.meta as Record<string, string | number> | null | undefined)?.[COLLECTION_TEMPLATE_FIELD] ?? null);
		const dialogTitle = ui('interface.dialog_preview_title');
		/** True while the viewport uses the compact layout, matching the CSS media query (S3, S12). */
		const compactQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
			? window.matchMedia('(max-width: 700px), (max-height: 500px)')
			: null;
		const compactLayout = ref(compactQuery?.matches ?? false);
		const pages = computed(() => Array.from({ length: pageCount.value }, (unused, index) => index + 1));
		const hasDocument = computed(() => pageSizes.value.length > 0);
		const canGoPrev = computed(() => hasDocument.value && pageNumber.value > 1);
		const canGoNext = computed(() => hasDocument.value && pageNumber.value < pageCount.value);
		const canZoomIn = computed(() => zoom.value < PREVIEW_MAX_ZOOM);
		const canZoomOut = computed(() => zoom.value > PREVIEW_MIN_ZOOM);

		const searchState = computed((): 'reading' | 'no_text' | 'no_results' | 'failed' | 'ready' => {
			if (searchFailed.value) return 'failed';
			if (searchPages.value === null) return 'reading';
			if (!searchPages.value.some((items) => items.some((item) => item.str.trim() !== ''))) return 'no_text';

			return searchQuery.value.trim() !== '' && matches.value.length === 0 ? 'no_results' : 'ready';
		});
		const searchNote = computed(() => {
			const notes: Record<typeof searchState.value, MessageKey | null> = {
				reading: 'interface.search_reading',
				no_text: 'interface.search_no_text',
				no_results: 'interface.search_no_results',
				failed: 'interface.search_failed',
				ready: null,
			};
			const key = notes[searchState.value]
				?? (searchTruncated.value ? 'interface.search_truncated' : null);
			if (searchTruncated.value && searchState.value === 'no_results') return ui('interface.search_truncated');

			return key ? ui(key) : '';
		});
		const searchCount = computed(() => {
			if (matches.value.length > 0) {
				return ui('interface.search_count', { current: matchIndex.value + 1, total: matches.value.length });
			}

			return searchState.value === 'no_results' ? ui('interface.search_count_none') : '';
		});

		/** One entry per page: its own fit scale, so mixed page sizes all fit the stage (S4). */
		const pageLayouts = computed(() => pageSizes.value.map((size) => {
			const scale = computePreviewScale({
				fitMode: fitMode.value,
				pageWidth: size.width,
				pageHeight: size.height,
				stageWidth: stageBox.value.width,
				stageHeight: stageBox.value.height,
				zoom: zoom.value,
			});

			return { scale, width: size.width * scale, height: size.height * scale };
		}));
		const zoomPercent = computed(() => previewZoomPercent(pageLayouts.value[pageNumber.value - 1]?.scale || 1));

		/** The active engine, replaced on every open and destroyed on close or unmount. */
		let pdfEngine: PdfPreviewEngine | null = null;
		/** One object URL per open preview, shared by the new tab and the dialog download. */
		let previewObjectUrl: string | null = null;
		/** Incremented on every open/close so a late open cannot resurrect a closed dialog. */
		let previewRequestId = 0;
		/** Incremented on every action run, record change or unmount so late outcomes are ignored. */
		let actionRequestId = 0;
		/** Cancels the request in flight when its preview, record or component goes away (S18). */
		let runController: AbortController | null = null;
		/** Incremented whenever the document is replaced or destroyed; late paints are dropped. */
		let renderToken = 0;
		let rotationPending = false;
		let scrollFrame: number | null = null;
		let stageObserver: ResizeObserver | null = null;
		let sheetObserver: IntersectionObserver | null = null;
		let thumbObserver: IntersectionObserver | null = null;
		const sheetElements = new Map<number, HTMLElement>();
		const sheetCanvases = new Map<number, HTMLCanvasElement>();
		const sheetTextLayers = new Map<number, HTMLElement>();
		const thumbElements = new Map<number, HTMLElement>();
		const thumbCanvases = new Map<number, HTMLCanvasElement>();
		/** The scale key already painted per page, so an unchanged page is never repainted. */
		const renderedSheets = new Map<number, string>();
		const renderedThumbs = new Map<number, string>();
		const nearSheets = new Set<number>();
		const nearThumbs = new Set<number>();

		function elementFrom(value: unknown): HTMLElement | null {
			return typeof HTMLElement !== 'undefined' && value instanceof HTMLElement ? value : null;
		}

		function canvasFrom(value: unknown): HTMLCanvasElement | null {
			return typeof HTMLCanvasElement !== 'undefined' && value instanceof HTMLCanvasElement ? value : null;
		}

		function setSheetElement(page: number, value: unknown): void {
			const element = elementFrom(value);
			if (element) sheetElements.set(page, element);
			else sheetElements.delete(page);
		}

		function setSheetCanvas(page: number, value: unknown): void {
			const canvas = canvasFrom(value);
			if (canvas) sheetCanvases.set(page, canvas);
			else sheetCanvases.delete(page);
		}

		function setSheetTextLayer(page: number, value: unknown): void {
			const element = elementFrom(value);
			if (element) sheetTextLayers.set(page, element);
			else sheetTextLayers.delete(page);
		}

		function setThumbElement(page: number, value: unknown): void {
			const element = elementFrom(value);
			if (element) thumbElements.set(page, element);
			else thumbElements.delete(page);
		}

		function setThumbCanvas(page: number, value: unknown): void {
			const canvas = canvasFrom(value);
			if (canvas) thumbCanvases.set(page, canvas);
			else thumbCanvases.delete(page);
		}

		/** The stage content box: client size without padding or dock reserve, and no scrollbar. */
		function measureStage(): { width: number; height: number } {
			const stage = previewStage.value;
			if (!stage) return { width: 0, height: 0 };

			const style = getComputedStyle(stage);
			const pages = previewPages.value;
			const pagesStyle = pages ? getComputedStyle(pages) : null;
			const inset = (source: CSSStyleDeclaration | null, side: string): number =>
				Number.parseFloat(source?.[side as 'paddingLeft'] ?? '') || 0;

			return previewStageBox({
				clientWidth: stage.clientWidth,
				clientHeight: stage.clientHeight,
				paddingLeft: inset(style, 'paddingLeft'),
				paddingRight: inset(style, 'paddingRight'),
				paddingTop: inset(style, 'paddingTop'),
				paddingBottom: inset(style, 'paddingBottom'),
				pagesPaddingBottom: inset(pagesStyle, 'paddingBottom'),
			});
		}

		function updateStageBox(): void {
			const next = measureStage();
			const current = stageBox.value;
			if (next.width === current.width && next.height === current.height) return;

			stageBox.value = next;
		}

		function sheetFrameStyle(page: number): Record<string, string> {
			const layout = pageLayouts.value[page - 1];
			if (!layout) return { width: '0px', height: '0px' };

			return { width: `${layout.width}px`, height: `${layout.height}px` };
		}

		function thumbFrameStyle(page: number): Record<string, string> {
			const size = pageSizes.value[page - 1];
			const height = size && size.width > 0
				? Math.round((RAIL_THUMB_WIDTH * size.height) / size.width)
				: RAIL_THUMB_WIDTH;

			return { width: `${RAIL_THUMB_WIDTH}px`, height: `${height}px` };
		}

		/** Paints one sheet at the current rotation and scale unless it already is (S4). */
		async function renderSheet(page: number): Promise<void> {
			const engine = pdfEngine;
			const layout = pageLayouts.value[page - 1];
			const canvas = sheetCanvases.get(page);
			const textLayer = sheetTextLayers.get(page);

			if (!engine || !layout || !(layout.scale > 0) || !canvas || !textLayer) return;

			const turn = rotation.value;
			const key = `${turn}:${layout.scale}`;
			if (renderedSheets.get(page) === key) return;

			const token = renderToken;
			renderedSheets.set(page, key);

			try {
				await engine.render(page, turn, layout.scale, canvas, textLayer);
			} catch {
				if (token !== renderToken || engine !== pdfEngine) return;
				renderedSheets.delete(page);
				previewError.value = ui('interface.preview_render_failed');

				return;
			}

			if (token !== renderToken || engine !== pdfEngine) return;
			// The page may have scrolled out while its bitmap was being painted.
			if (!nearSheets.has(page)) releaseSheet(page);
			else highlightPage(page);
		}

		/** Puts the current matches on one page's text layer; a released layer has nothing to mark. */
		function highlightPage(page: number): void {
			const layer = sheetTextLayers.get(page);
			const items = searchPages.value?.[page - 1];
			if (!layer || !items) return;

			const current = matches.value[matchIndex.value];
			const mark = highlightMatches(
				Array.from(layer.querySelectorAll<HTMLElement>('[data-text-item]')),
				items,
				matches.value.filter((match) => match.page === page),
				current,
			);

			if (mark && revealPending) {
				revealPending = false;
				scrollToMark(mark);
			}
		}

		/** Places a mark a third of the way down the stage, clear of the find bar and the dock. */
		function scrollToMark(mark: HTMLElement): void {
			const stage = previewStage.value;
			if (!stage) return;

			const box = stage.getBoundingClientRect();
			const target = mark.getBoundingClientRect();
			stage.scrollTo({
				top: stage.scrollTop + target.top - box.top - stage.clientHeight / 3,
				left: stage.scrollLeft + target.left - box.left - stage.clientWidth / 2,
				behavior: 'auto',
			});
		}

		/** Highlights every painted page and brings the current match into view. */
		function showMatch(): void {
			const match = matches.value[matchIndex.value];
			revealPending = Boolean(match);
			for (const page of sheetTextLayers.keys()) highlightPage(page);
			// Not painted yet: scroll to its page, and the paint reveals the mark.
			if (match && revealPending) goToPage(match.page, 'auto');
		}

		function updateMatches(): void {
			matches.value = searchPages.value ? findMatches(searchPages.value, searchQuery.value) : [];
			matchIndex.value = 0;
			showMatch();
		}

		function setSearchQuery(value: string | null): void {
			searchQuery.value = value ?? '';
			updateMatches();
		}

		function stepMatch(direction: 1 | -1): void {
			const total = matches.value.length;
			if (total === 0) return;

			matchIndex.value = (matchIndex.value + direction + total) % total;
			showMatch();
		}

		/** Reads every page once per document; a replaced or closed preview drops the result. */
		async function readDocumentText(): Promise<void> {
			const engine = pdfEngine;
			if (!engine || searchReading.value || searchPages.value) return;

			const token = renderToken;
			searchReading.value = true;
			searchFailed.value = false;

			try {
				const read = await readSearchPages(
					pageCount.value,
					(page) => engine.text(page),
					() => token === renderToken && engine === pdfEngine,
				);
				if (!read) return;

				searchTruncated.value = read.truncated;
				searchPages.value = read.pages;
				searchReading.value = false;
				updateMatches();
			} catch {
				if (token !== renderToken || engine !== pdfEngine) return;
				searchReading.value = false;
				searchFailed.value = true;
			}
		}

		function openSearch(): void {
			if (!hasDocument.value) return;

			searchOpen.value = true;
			railOpen.value = false;
			void readDocumentText();
			void nextTick(() => {
				const input = findBar.value?.querySelector('input');
				input?.focus();
				input?.select();
			});
		}

		function closeSearch(): void {
			searchOpen.value = false;
			searchQuery.value = '';
			updateMatches();
			void nextTick(() => dialog.value?.querySelector<HTMLElement>('.find-toggle button')?.focus());
		}

		function resetSearch(): void {
			searchOpen.value = false;
			searchQuery.value = '';
			searchPages.value = null;
			searchReading.value = false;
			searchFailed.value = false;
			searchTruncated.value = false;
			matches.value = [];
			matchIndex.value = 0;
			revealPending = false;
		}

		/** Frees an off-screen page's bitmap so a long document keeps only what is on screen (S4). */
		function releaseSheet(page: number): void {
			releasePageCanvas(sheetCanvases.get(page), sheetTextLayers.get(page));
			renderedSheets.delete(page);
		}

		/** Paints one rail thumbnail; a thumbnail failure never interrupts reading the pages. */
		async function renderThumb(page: number): Promise<void> {
			const engine = pdfEngine;
			const size = pageSizes.value[page - 1];
			const canvas = thumbCanvases.get(page);

			if (!engine || !size || !(size.width > 0) || !canvas) return;

			const scale = RAIL_THUMB_WIDTH / size.width;
			const turn = rotation.value;
			const key = `${turn}:${scale}`;
			if (renderedThumbs.get(page) === key) return;

			const token = renderToken;
			renderedThumbs.set(page, key);

			try {
				await engine.render(page, turn, scale, canvas, null);
			} catch {
				if (token !== renderToken || engine !== pdfEngine) return;
				renderedThumbs.delete(page);
			}
		}

		function refreshSheets(): void {
			for (const page of nearSheets) void renderSheet(page);
		}

		function refreshThumbs(): void {
			for (const page of nearThumbs) void renderThumb(page);
		}

		/** A better scale or rotation re-renders what is on screen, lazily (S4). */
		watch(pageLayouts, () => {
			refreshSheets();
		});

		watch([rotation, pageSizes], () => {
			refreshThumbs();
		});

		function pageFromEntry(target: IntersectionObserverEntry['target']): number {
			const page = Number((target as HTMLElement).dataset?.page);

			return Number.isFinite(page) && page > 0 ? page : 0;
		}

		function observePages(): void {
			disconnectObservers();

			const stage = previewStage.value;
			if (!stage) return;

			if (typeof ResizeObserver !== 'undefined') {
				stageObserver = new ResizeObserver(() => updateStageBox());
				stageObserver.observe(stage);
			}

			if (typeof IntersectionObserver !== 'undefined') {
				sheetObserver = new IntersectionObserver(
					(entries) => {
						for (const entry of entries) {
							const page = pageFromEntry(entry.target);
							if (page === 0) continue;

							if (entry.isIntersecting) {
								nearSheets.add(page);
								void renderSheet(page);
							} else {
								nearSheets.delete(page);
								releaseSheet(page);
							}
						}
					},
					{ root: stage, rootMargin: `${LAZY_MARGIN_PX}px 0px` },
				);
				for (const element of sheetElements.values()) sheetObserver.observe(element);

				const rail = previewRail.value;
				if (rail) {
					thumbObserver = new IntersectionObserver(
						(entries) => {
							for (const entry of entries) {
								const page = pageFromEntry(entry.target);
								if (page === 0) continue;

								if (entry.isIntersecting) {
									nearThumbs.add(page);
									void renderThumb(page);
								} else {
									nearThumbs.delete(page);
								}
							}
						},
						{ root: rail, rootMargin: `${LAZY_THUMB_MARGIN_PX}px 0px` },
					);
					for (const element of thumbElements.values()) thumbObserver.observe(element);
				}
			}

			refreshSheets();
		}

		function disconnectObservers(): void {
			stageObserver?.disconnect();
			stageObserver = null;
			sheetObserver?.disconnect();
			sheetObserver = null;
			thumbObserver?.disconnect();
			thumbObserver = null;

			if (scrollFrame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scrollFrame);
			scrollFrame = null;
		}

		function scrollBehavior(smooth: boolean): ScrollBehavior {
			if (!smooth) return 'auto';
			const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
				&& window.matchMedia('(prefers-reduced-motion: reduce)').matches;

			return reduced ? 'auto' : 'smooth';
		}

		/** Scrolls the stage so `page` starts at its top; the current page keeps its place. */
		function scrollToPage(page: number, behavior: ScrollBehavior): void {
			const stage = previewStage.value;
			const element = sheetElements.get(page);
			if (!stage || !element) return;

			const top = element.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop;
			if (typeof stage.scrollTo === 'function') stage.scrollTo({ top, behavior });
			else stage.scrollTop = top;
		}

		function keepCurrentPageVisible(): void {
			void nextTick(() => scrollToPage(pageNumber.value, scrollBehavior(false)));
		}

		function syncPageFromScroll(): void {
			const stage = previewStage.value;
			if (!stage || !hasDocument.value) return;

			const stageTop = stage.getBoundingClientRect().top;
			const pageTops: number[] = [];

			for (const page of pages.value) {
				const element = sheetElements.get(page);
				if (!element) continue;
				pageTops.push(element.getBoundingClientRect().top - stageTop + stage.scrollTop);
			}

			const next = previewPageFromScroll({
				pageTops,
				scrollTop: stage.scrollTop,
				viewportHeight: stage.clientHeight,
			});
			if (next !== pageNumber.value) pageNumber.value = next;
		}

		/** Coalesces scroll events into one page lookup per animation frame (S4). */
		function handleStageScroll(): void {
			if (typeof requestAnimationFrame !== 'function') {
				syncPageFromScroll();

				return;
			}

			if (scrollFrame !== null) return;

			scrollFrame = requestAnimationFrame(() => {
				scrollFrame = null;
				syncPageFromScroll();
			});
		}

		function goToPage(page: number, behavior: ScrollBehavior = scrollBehavior(true)): void {
			const next = clampPage(page, pageCount.value);
			pageNumber.value = next;
			scrollToPage(next, behavior);
		}

		function previousPage(): void {
			if (!hasDocument.value) return;
			goToPage(pageNumber.value - 1);
		}

		function nextPage(): void {
			if (!hasDocument.value) return;
			goToPage(pageNumber.value + 1);
		}

		function applyZoom(next: number): void {
			const clamped = Math.min(PREVIEW_MAX_ZOOM, Math.max(PREVIEW_MIN_ZOOM, next));
			if (clamped === zoom.value) return;

			zoom.value = clamped;
			keepCurrentPageVisible();
		}

		function zoomIn(): void {
			applyZoom(stepPreviewZoom(zoom.value, 1));
		}

		function zoomOut(): void {
			applyZoom(stepPreviewZoom(zoom.value, -1));
		}

		function setFitMode(mode: PreviewFitMode): void {
			if (fitMode.value === mode && zoom.value === 1) return;

			fitMode.value = mode;
			zoom.value = 1;
			keepCurrentPageVisible();
		}

		/** Measures every page at one rotation, stopping early when the preview is replaced. */
		async function measureSizes(
			engine: PdfPreviewEngine,
			turn: PreviewRotation,
			count: number,
			previewId: number,
		): Promise<PdfPageSize[] | null> {
			const sizes: PdfPageSize[] = [];

			for (let page = 1; page <= count; page += 1) {
				sizes.push(await engine.size(page, turn));
				if (previewId !== previewRequestId) return null;
			}

			return sizes;
		}

		async function rotatePage(): Promise<void> {
			const engine = pdfEngine;
			if (!engine || !hasDocument.value || rotationPending) return;

			const previewId = previewRequestId;
			const turn = nextRotation(rotation.value);
			rotationPending = true;

			try {
				const sizes = await measureSizes(engine, turn, pageCount.value, previewId);
				if (!sizes || previewId !== previewRequestId || engine !== pdfEngine) return;

				rotation.value = turn;
				pageSizes.value = sizes;
				renderedSheets.clear();
				renderedThumbs.clear();
				await nextTick();
				refreshSheets();
				refreshThumbs();
				keepCurrentPageVisible();
			} catch {
				if (previewId !== previewRequestId) return;
				previewError.value = ui('interface.preview_render_failed');
			} finally {
				rotationPending = false;
			}
		}

		function resetDocumentState(): void {
			resetSearch();
			pageCount.value = 0;
			pageNumber.value = 1;
			rotation.value = 0;
			fitMode.value = 'page';
			zoom.value = 1;
			pageSizes.value = [];
			stageBox.value = { width: 0, height: 0 };
			nearSheets.clear();
			nearThumbs.clear();
			renderedSheets.clear();
			renderedThumbs.clear();
			sheetElements.clear();
			sheetCanvases.clear();
			sheetTextLayers.clear();
			thumbElements.clear();
			thumbCanvases.clear();
		}

		/**
		 * Opens the dialog at once on a skeleton (S6), before the document is requested and
		 * before PDF.js starts, so the reader never waits on a blank screen.
		 */
		async function startPreview(): Promise<void> {
			const previewId = ++previewRequestId;

			await destroyPreviewEngine();
			// A close (or a newer open) during the awaited teardown wins: never reopen here.
			if (previewId !== previewRequestId) return;
			releasePreviewUrl();
			resetDocumentState();
			previewError.value = '';
			failure.value = null;
			previewFilename.value = '';
			railOpen.value = false;
			previewOpen.value = true;

			const element = dialog.value;
			if (element && !element.open) element.showModal();
			await nextTick();
			if (previewId !== previewRequestId) return;
			updateStageBox();
		}

		async function loadDocument(previewId: number, engine: PdfPreviewEngine): Promise<void> {
			const count = Math.max(0, Math.floor(engine.pageCount));
			if (count === 0) {
				previewError.value = ui('interface.preview_render_failed');

				return;
			}

			const sizes = await measureSizes(engine, rotation.value, count, previewId);
			if (!sizes || previewId !== previewRequestId || engine !== pdfEngine) return;

			pageSizes.value = sizes;
			pageCount.value = count;
			pageNumber.value = clampPage(1, count);
			await nextTick();
			if (previewId !== previewRequestId || engine !== pdfEngine) return;
			updateStageBox();
			observePages();
		}

		/** Takes the generated blob: publishes one object URL, opens PDF.js and paints the pages. */
		async function showPreviewDocument(blob: Blob, filename: string): Promise<void> {
			const previewId = previewRequestId;
			if (!previewOpen.value) return;

			releasePreviewUrl();
			const objectUrl = URL.createObjectURL(blob);
			previewObjectUrl = objectUrl;
			previewUrl.value = objectUrl;
			openableInTab.value = canOpenInTab(blob);
			previewFilename.value = filename;
			previewError.value = '';

			try {
				// S15: PDF.js and the worker source are their own lazy chunk, so a Studio session
				// that never opens the preview neither downloads nor evaluates them.
				const { openPdf } = await import('./pdf-renderer.ts');
				if (previewId !== previewRequestId || !previewOpen.value) return;
				const engine = await openPdf(blob);
				if (previewId !== previewRequestId || !previewOpen.value) {
					try { await engine.destroy(); } catch { /* The preview was already closed. */ }

					return;
				}
				pdfEngine = engine;
				renderToken += 1;
				await loadDocument(previewId, engine);
			} catch {
				if (previewId !== previewRequestId) return;
				previewError.value = ui('interface.preview_render_failed');
			}
		}

		/** Re-requests the document from the dialog's error card (S6). */
		function retryPreview(): void {
			if (loading.value) return;

			void run('preview');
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

		function handleWindowResize(): void {
			if (!previewOpen.value) return;

			updateStageBox();
		}

		onMounted(() => {
			window.addEventListener('resize', handleWindowResize);
			compactQuery?.addEventListener('change', handleCompactChange);
		});

		onBeforeUnmount(() => {
			previewRequestId++;
			actionRequestId += 1;
			runController?.abort();
			window.removeEventListener('resize', handleWindowResize);
			compactQuery?.removeEventListener('change', handleCompactChange);
			previewOpen.value = false;
			railOpen.value = false;
			void destroyPreviewEngine();
			releasePreviewUrl();
		});

		function releasePreviewUrl(): void {
			if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
			previewObjectUrl = null;
			previewUrl.value = '';
			openableInTab.value = false;
		}

		/** Stops pending renders and destroys the active engine; safe to call repeatedly. */
		async function destroyPreviewEngine(): Promise<void> {
			renderToken += 1;
			disconnectObservers();
			const engine = pdfEngine;
			pdfEngine = null;
			if (!engine) return;
			try { await engine.destroy(); } catch { /* Best effort: the dialog is closing. */ }
		}

		/** Native dialog close (button, Escape or `close()`): release the renderer and blob URL. */
		function closePreview(): void {
			const element = dialog.value;
			if (element?.open) element.close();
			runController?.abort();
			previewRequestId++;
			previewOpen.value = false;
			previewError.value = '';
			failure.value = null;
			previewFilename.value = '';
			railOpen.value = false;
			disconnectObservers();
			void destroyPreviewEngine();
			releasePreviewUrl();
			resetDocumentState();
		}

		function closeDialog(): void {
			const element = dialog.value;
			if (!element) return;

			if (element.open) element.close();
			else closePreview();
		}

		/** The narrow rail opens over the stage and closes with its toggle or Escape (S3). */
		function toggleRail(): void {
			if (!compactLayout.value) return;

			railOpen.value = !railOpen.value;
			if (railOpen.value) void nextTick(() => refreshThumbs());
		}

		function closeRail(): void {
			railOpen.value = false;
		}

		/** A layout switch never leaves the narrow rail open or remembered. */
		watch(compactLayout, () => {
			railOpen.value = false;
		});

		/**
		 * Preview keys (S5): arrows change page, `+`/`-` zoom and Escape closes the rail first
		 * and the dialog on the next press. Ctrl/Cmd+F opens the find bar, which Escape closes
		 * first; other modified combinations stay with the browser.
		 *
		 * Studio prevents Escape's default at the window level, so the native dialog close
		 * request never arrives; the preview therefore handles the key itself.
		 */
		function handleDialogKeydown(event: KeyboardEvent): void {
			// Inside the search field Enter walks the matches and the other keys type.
			const typing = (event.target as HTMLElement | null)?.tagName === 'INPUT';
			if (typing && event.key === 'Enter' && !event.isComposing) {
				event.preventDefault();
				stepMatch(event.shiftKey ? -1 : 1);

				return;
			}

			const action = previewShortcut(event);
			if (!action || (typing && action !== 'escape' && action !== 'find')) return;
			// Without a document there is nothing to search: the browser keeps the key.
			if (action === 'find' && !hasDocument.value) return;

			event.preventDefault();
			event.stopPropagation();

			if (action === 'find') {
				openSearch();

				return;
			}

			if (action === 'escape' && searchOpen.value) {
				closeSearch();

				return;
			}

			if (action === 'escape') {
				if (compactLayout.value && railOpen.value) {
					closeRail();

					return;
				}

				closeDialog();

				return;
			}

			if (!hasDocument.value) return;

			if (action === 'prev') previousPage();
			else if (action === 'next') nextPage();
			else if (action === 'zoom_in') zoomIn();
			else if (action === 'zoom_out') zoomOut();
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
			const controller = new AbortController();
			runController = controller;
			loading.value = true;
			error.value = '';
			status.value = action === 'preview' ? ui('interface.preview_generating') : ui('interface.generating_pdf');
			if (action === 'download') notifyToast(stores, 'PDF Studio', ui('interface.generating_pdf'), 'warning');
			if (action === 'preview') {
				// The dialog opens before the request finishes: the skeleton is the loading state (S6).
				await startPreview();
				if (requestId !== actionRequestId) return;
			}

			try {
				// Both Studio buttons read the generated PDF blob; the server HTML preview
				// route stays available to API clients and is not embedded in the dialog.
				const result = await requestItemDocument(api as unknown as ApiClient, {
					collection: props.collection,
					id: String(props.primaryKey),
					action: 'download',
					locale,
					signal: controller.signal,
				});
				if (requestId !== actionRequestId) return;

				if (action === 'preview') {
					await showPreviewDocument(result.response?.data as Blob, filenameToast(result));
				} else {
					const filename = filenameToast(result);
					notifyToast(stores, 'PDF Studio', ui('interface.downloaded', { filename }), 'success');
					const objectUrl = URL.createObjectURL(result.response?.data as Blob);
					triggerDownload(objectUrl, filename);
					window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
				}
			} catch (cause) {
				if (requestId !== actionRequestId) return;
				// A cancelled request is not a failure.
				if (controller.signal.aborted) return;
				error.value = messageFor(cause, action);
				if (action === 'preview' && previewOpen.value) {
					const read = cause instanceof ItemActionError ? await readApiFailure(cause.cause) : null;
					if (requestId !== actionRequestId || !previewOpen.value) return;
					failure.value = read;
					previewError.value = error.value;
				}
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
			loading,
			status,
			error,
			previewUrl,
			openableInTab,
			previewFilename,
			previewOpen,
			previewError,
			failure,
			admin,
			configurationLink,
			templateId,
			previewStage,
			previewPages,
			previewRail,
			dialog,
			dialogTitle,
			compactLayout,
			railOpen,
			findBar,
			searchOpen,
			searchQuery,
			searchState,
			searchNote,
			searchCount,
			matches,
			openSearch,
			closeSearch,
			setSearchQuery,
			stepMatch,
			pages,
			pageCount,
			pageNumber,
			rotation,
			fitMode,
			zoom,
			zoomPercent,
			hasDocument,
			canGoPrev,
			canGoNext,
			canZoomIn,
			canZoomOut,
			sheetFrameStyle,
			thumbFrameStyle,
			setSheetElement,
			setSheetCanvas,
			setSheetTextLayer,
			setThumbElement,
			setThumbCanvas,
			handleStageScroll,
			goToPage,
			previousPage,
			nextPage,
			zoomIn,
			zoomOut,
			setFitMode,
			rotatePage,
			toggleRail,
			retryPreview,
			handleDialogKeydown,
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
.hint { color: color-mix(in srgb, var(--theme--foreground, #18202a), var(--theme--background, #fff) 15%); }
.visually-hidden { position: absolute; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
/* S10: the same hidden-label box, revealed as visible text on large screens. */
.control-label { position: absolute; inline-size: 1px; block-size: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }

dialog { inset: 0; margin: auto; width: 96%; height: 94vh; max-width: 100%; max-height: 100dvh; box-sizing: border-box; border: 0; border-radius: var(--theme--border-radius, 8px); background: var(--theme--background, #fff); color: var(--theme--foreground, #18202a); padding: 0; overflow: hidden; }
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: rgb(0 0 0 / 0.55); }

.dialog-bar { flex: 0 0 auto; display: flex; align-items: center; gap: 0.875rem; padding: 0.625rem 0.875rem; border-block-end: 1px solid var(--theme--border-color, #d3dae4); }
.dialog-title { min-inline-size: 0; max-inline-size: 100%; margin: 0; margin-inline-end: auto; font-size: 0.9375rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* S13: rotate, open in new tab and download form one actions group apart from the header. */
.bar-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 0.5rem; }
/* S20: the new-tab control is a Directus v-button link; only its ink is mixed to stay readable in dark themes (S14). */
.dialog-bar :deep(.open-tab a.button) { color: color-mix(in srgb, var(--theme--primary, #6644ff), var(--theme--foreground, #18202a) 30%); text-decoration: none; }
.dialog-bar :deep(.open-tab a.button:hover) { color: var(--theme--primary, #6644ff); }
/* S10: header controls never shrink below their hit area; the title gives way instead. */
.dialog-bar :deep(button.button), .dialog-bar :deep(a.button) { flex: 0 0 auto; min-block-size: 2.25rem; min-inline-size: 2.25rem; }

.preview-body { position: relative; flex: 1 1 auto; display: flex; min-block-size: 0; min-inline-size: 0; }
/* The wrapper does not scroll: the dock and the loading and error cards stay over the visible stage. */
.preview-stage-wrap { position: relative; flex: 1 1 auto; min-inline-size: 0; min-block-size: 0; }

.preview-rail { display: flex; flex: 0 0 auto; flex-direction: column; gap: 0.625rem; inline-size: 7rem; padding: 0.75rem; overflow: auto; border-inline-end: 1px solid var(--theme--border-color, #d3dae4); background: var(--theme--background, #fff); box-sizing: border-box; }
.preview-rail[hidden] { display: none; }
.rail-thumb { display: grid; flex: none; justify-items: center; gap: 0.25rem; min-block-size: 36px; padding: 0.375rem; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.rail-thumb:hover { background: var(--theme--background-subdued, #f0f4f9); }
.rail-thumb:focus-visible { outline: 2px solid var(--theme--primary, #6644ff); outline-offset: 2px; }
.rail-thumb-frame { display: block; box-sizing: border-box; overflow: hidden; background: #fff; outline: 1px solid var(--theme--border-color, #d3dae4); }
.rail-thumb[aria-current="true"] .rail-thumb-frame { outline: 2px solid var(--theme--primary, #6644ff); }
.rail-thumb-frame canvas { display: block; inline-size: 100%; block-size: 100%; }
.rail-thumb-number { font-size: 0.75rem; font-variant-numeric: tabular-nums; color: color-mix(in srgb, var(--theme--foreground, #18202a), var(--theme--background, #fff) 15%); }

.preview-stage { position: absolute; inset: 0; padding: 1.5rem; overflow: auto; background: var(--theme--background-subdued, #f0f4f9); box-sizing: border-box; }
.preview-stage:focus-visible { outline: 2px solid var(--theme--primary, #6644ff); outline-offset: -2px; }
.preview-pages { display: flex; flex-direction: column; align-items: center; gap: 1.25rem; inline-size: max-content; min-inline-size: 100%; padding-block-end: 4.5rem; box-sizing: border-box; }
/* S23: room to scroll the first lines out from under the find bar. */
.preview-pages.searching { padding-block-start: 3.5rem; }
.preview-sheet { flex: none; }
.preview-sheet-frame { position: relative; overflow: clip; background: #fff; box-shadow: 0 2px 12px rgb(26 36 51 / 0.2); }
.preview-sheet-frame canvas { display: block; inline-size: 100%; block-size: 100%; }
.preview-sheet-frame .textLayer { position: absolute; inset: 0; overflow: clip; user-select: text; -webkit-user-select: text; }

/* S23: the find bar floats over the top of the stage, away from the dock. */
.preview-find { position: absolute; inset-block-start: 0.75rem; inset-inline-end: 1.25rem; z-index: 2; inline-size: 24rem; max-inline-size: calc(100% - 1.5rem); padding: 0.375rem; border-radius: var(--theme--border-radius, 6px); background: var(--theme--background, #fff); box-shadow: 0 0 12px rgb(23 41 64 / 0.2); box-sizing: border-box; }
.find-row { display: flex; align-items: center; gap: 0.125rem; }
.find-input { flex: 1 1 auto; min-inline-size: 0; --v-input-padding: 0.5rem; }
.find-count { font-size: 0.8125rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
.preview-find :deep(button.button) { flex: 0 0 auto; min-block-size: 2.25rem; min-inline-size: 2.25rem; }
.find-note { margin: 0; padding: 0.5rem 0.5rem 0.25rem; font-size: 0.8125rem; }
/* The marks sit on the transparent text layer, so they stay translucent over the page. */
.preview-sheet-frame .textLayer :deep(mark.search-hit) { padding: 0; border-radius: 2px; background: rgb(255 204 0 / 0.4); color: transparent; }
.preview-sheet-frame .textLayer :deep(mark.search-hit.current) { background: rgb(255 122 0 / 0.5); box-shadow: 0 0 0 2px rgb(230 100 0); }

.preview-message { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 0.75rem; padding: 1.25rem; text-align: center; }
.preview-message p { margin: 0; color: color-mix(in srgb, var(--theme--foreground, #18202a), var(--theme--background, #fff) 15%); font-size: 0.875rem; }
/* S16: the loader is sized from the stage, so it grows on big screens and never scrolls on small ones. */
.preview-loading { container-type: size; }
/* The card takes clicks; the pages around it still scroll. With a document open it sits at the top. */
.preview-error { pointer-events: none; }
.preview-error > * { pointer-events: auto; }
.preview-error-page { place-content: start center; }
/* The paper stays paper in both themes: fixed white and ink, tinted by the theme's primary. */
.preview-skeleton { --sheet: min(100cqw, (100cqh - 2.5rem) * 0.7071, 34rem); --ink: #dde2ea; --ink-strong: color-mix(in srgb, var(--theme--primary, #6644ff) 35%, #cbd2dd); position: relative; display: flex; flex-direction: column; inline-size: var(--sheet); aspect-ratio: 210 / 297; padding: calc(var(--sheet) * 0.11); overflow: hidden; background: #fff; box-shadow: 0 2px 12px rgb(26 36 51 / 0.2); box-sizing: border-box; }
.preview-skeleton i { display: block; flex: none; block-size: calc(var(--sheet) * 0.024); margin-block-end: calc(var(--sheet) * 0.038); border-radius: 2px; background: var(--ink); animation: preview-draw 520ms cubic-bezier(0.16, 1, 0.3, 1) calc(var(--step) * 90ms) backwards; }
.preview-skeleton .skeleton-title { inline-size: 58%; block-size: calc(var(--sheet) * 0.058); background: var(--ink-strong); }
.preview-skeleton .skeleton-meta { inline-size: 32%; margin-block-end: calc(var(--sheet) * 0.09); }
.preview-skeleton .skeleton-short { inline-size: 64%; }
.skeleton-table { margin-block: calc(var(--sheet) * 0.045) calc(var(--sheet) * 0.075); border-block-start: 2px solid var(--ink); }
.skeleton-table i { block-size: calc(var(--sheet) * 0.085); margin: 0; border-block-end: 1px solid var(--ink); border-radius: 0; background: linear-gradient(var(--ink), var(--ink)) 0 50% / 40% 28%, linear-gradient(var(--ink), var(--ink)) 66% 50% / 18% 28%, linear-gradient(var(--ink), var(--ink)) 100% 50% / 14% 28%; background-repeat: no-repeat; }
.skeleton-table .skeleton-head { background-image: linear-gradient(var(--ink-strong), var(--ink-strong)), linear-gradient(var(--ink-strong), var(--ink-strong)), linear-gradient(var(--ink-strong), var(--ink-strong)); }
/* Once the sheet is composed, a soft band passes over it while the request is pending. */
.preview-skeleton::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, transparent 30%, color-mix(in srgb, var(--theme--primary, #6644ff) 14%, transparent) 50%, transparent 70%); transform: translateY(-100%); animation: preview-sweep 2.8s ease-in-out 1.7s infinite; pointer-events: none; }
@keyframes preview-draw { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
@keyframes preview-sweep { 0% { transform: translateY(-100%); } 70%, 100% { transform: translateY(100%); } }
.preview-card { display: grid; gap: 1rem; justify-items: center; max-inline-size: 340px; padding: 1.5rem; border: 1px solid var(--theme--border-color, #d3dae4); border-radius: 12px; background: var(--theme--background, #fff); color: var(--theme--foreground, #18202a); }
.preview-retry { min-block-size: 2.25rem; }

.preview-dock { position: absolute; inset-block-end: 0.875rem; inset-inline-start: 50%; translate: -50% 0; z-index: 2; display: flex; align-items: center; gap: 0.625rem; padding: 0.3125rem; border-radius: 12px; background: var(--theme--background, #fff); box-shadow: 0 4px 18px rgb(0 0 0 / 0.2); white-space: nowrap; }
.preview-dock [hidden] { display: none; }
.preview-dock :deep(button.button) { min-block-size: 2.25rem; min-inline-size: 2.25rem; }
.dock-group { display: flex; align-items: center; gap: 0.125rem; }
.page-indicator, .zoom-level { min-inline-size: 3rem; text-align: center; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.fit-segment { display: flex; gap: 0.75rem; padding-inline: 0.375rem; }
.fit-button { min-block-size: 2.25rem; justify-content: center; }
/* S11: the full label is the visible one; phones swap in the short label and keep the full accessible name. */
.fit-label-short { display: none; }

@media (max-height: 560px) {
	dialog { inline-size: 100%; block-size: 100vh; block-size: 100dvh; max-inline-size: 100%; max-block-size: 100dvh; border-radius: 0; }
	.dialog-bar { padding-block: 0.3125rem; }
	.preview-stage { padding: 0.75rem; }
}

/* S3/S12: the compact layout includes narrow and short viewports in CSS and in the matchMedia query. */
@media (max-width: 700px), (max-height: 500px) {
	dialog { inline-size: 100%; block-size: 100vh; block-size: 100dvh; max-inline-size: 100%; max-block-size: 100dvh; border-radius: 0; }
	/* S13: the header group (toggle, filename, close) sits above the actions group. */
	.dialog-bar { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "rail title close" "actions actions actions"; align-items: center; gap: 0.375rem 0.5rem; padding: 0.375rem 0.5rem; }
	.rail-toggle { grid-area: rail; }
	.dialog-title { grid-area: title; margin: 0; }
	.dialog-close { grid-area: close; }
	.bar-actions { grid-area: actions; flex-wrap: wrap; gap: 0.375rem; }
	.dialog-bar :deep(.open-tab a.button), .dialog-bar :deep(.rotate-page.button) { inline-size: 2.75rem; padding-inline: 0; }
	/* The rail overlays the stage on compact screens and closes with Escape or its toggle (S3, S12). */
	.preview-rail { position: absolute; inset-block: 0; inset-inline-start: 0; z-index: 3; block-size: 100%; box-shadow: 0.5rem 0 1.25rem rgb(0 0 0 / 0.18); }
	.preview-stage { padding: 0.75rem; }
	.preview-find { inset-block-start: 0; inset-inline: 0; inline-size: auto; max-inline-size: none; border-radius: 0; }
	/* S11: the reserve clears the two-row dock that now also carries the fit segment. */
	.preview-pages { padding-block-end: 8.5rem; }
	/* S11: the dock wraps to two rows and never grows wider than the stage. */
	.preview-dock { flex-wrap: wrap; justify-content: center; gap: 0.125rem; inset-inline: 0.5rem; translate: none; margin-inline: auto; inline-size: fit-content; max-inline-size: calc(100% - 1rem); box-sizing: border-box; }
	.fit-label-full { display: none; }
	.fit-label-short { display: inline; }
}

/* S12/S13: short landscape keeps the header on one compact row and the dock on one slim row. */
@media (max-height: 500px) and (orientation: landscape) {
	.dialog-bar { grid-template-columns: auto minmax(0, 1fr) auto auto; grid-template-areas: "rail title actions close"; gap: 0.375rem; padding: 0.25rem 0.5rem; }
	.bar-actions { flex-wrap: nowrap; }
	.preview-stage { padding: 0.5rem; }
	.preview-pages { padding-block-end: 3.875rem; }
	.preview-dock { flex-wrap: nowrap; inset-block-end: 0.375rem; gap: 0.375rem; padding: 0.125rem; }
}

/* S10/S12: every dialog control grows to a 44px touch target on compact and touch layouts. */
@media (max-width: 700px), (max-height: 500px), (pointer: coarse) {
	.dialog-bar :deep(button.button), .dialog-bar :deep(a.button) { min-block-size: 2.75rem; min-inline-size: 2.75rem; }
	.preview-dock :deep(button.button), .fit-button, .preview-retry { min-block-size: 2.75rem; min-inline-size: 2.75rem; }
	.rail-thumb { min-block-size: 44px; }
	.preview-find :deep(button.button) { min-block-size: 2.75rem; min-inline-size: 2.75rem; }
	.find-input { --v-input-height: 2.75rem; block-size: 2.75rem; }
}

/* S10: wide screens have room to spell out the two labeled header controls. */
@media (min-width: 1024px) {
	.control-label { position: static; inline-size: auto; block-size: auto; margin: 0; overflow: visible; clip: auto; clip-path: none; }
	.dialog-bar :deep(.rotate-page.button), .dialog-bar :deep(.open-tab a.button) { inline-size: auto; padding-inline: 0.5rem; }
	.dialog-bar :deep(.content) { gap: 0.5rem; }
}

@media (prefers-reduced-motion: reduce) {
	.preview-skeleton i { animation: none; }
	.preview-skeleton::after { display: none; }
}
</style>
