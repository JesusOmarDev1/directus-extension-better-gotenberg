/**
 * The preview viewer's state (S4): page, zoom, fit, search, rail, render and request
 * tokens, cancellation and teardown. No Vue and no DOM queries of its own: the component
 * passes a `wrap` that makes the state reactive and a `view` that reaches its elements.
 */
import {
	canOpenInTab,
	clampPage,
	computePreviewScale,
	nextRotation,
	PREVIEW_MAX_ZOOM,
	PREVIEW_MIN_ZOOM,
	previewPageFromScroll,
	releasePageCanvas,
	stepPreviewZoom,
} from './actions.ts';
import { findMatches, highlightMatches, readSearchPages } from './search.ts';
import type { PreviewFitMode, PreviewRotation } from './actions.ts';
import type { PdfPageSize, PdfRenderer } from './pdf-renderer.ts';
import type { SearchMatch, TextItem } from './search.ts';
import type { ApiFailure } from '../shared/failure.ts';

/** The rail thumbnail width in CSS pixels; the page keeps its own aspect ratio (S3). */
export const RAIL_THUMB_WIDTH = 66;

export type SearchStatus = 'reading' | 'no_text' | 'no_results' | 'failed' | 'ready';

/** Every value is replaced, never mutated, so a shallow reactive wrapper tracks it all. */
export type ViewerState = {
	previewOpen: boolean;
	previewUrl: string;
	openableInTab: boolean;
	/** The shown copy is unencrypted while its download is not: never hand this one out. */
	protectedPreview: boolean;
	previewFilename: string;
	previewError: string;
	/** The endpoint's structured failure behind `previewError`; `null` for a local render failure. */
	failure: ApiFailure | null;
	pageCount: number;
	pageNumber: number;
	rotation: PreviewRotation;
	fitMode: PreviewFitMode;
	zoom: number;
	stageBox: { width: number; height: number };
	pageSizes: PdfPageSize[];
	compactLayout: boolean;
	railOpen: boolean;
	searchOpen: boolean;
	searchQuery: string;
	/** The text of every page once it has been read; `null` until then. */
	searchPages: TextItem[][] | null;
	searchReading: boolean;
	searchFailed: boolean;
	/** True when the document holds more text than a search keeps (S24). */
	searchTruncated: boolean;
	matches: SearchMatch[];
	matchIndex: number;
};

export type ViewerView = {
	showDialog(): void;
	/** Resolves once the DOM reflects the state. */
	tick(): Promise<void>;
	measureStage(): { width: number; height: number };
	observePages(): void;
	disconnectObservers(): void;
	clearElements(): void;
	sheetCanvas(page: number): HTMLCanvasElement | undefined;
	textLayer(page: number): HTMLElement | undefined;
	textLayerPages(): Iterable<number>;
	thumbCanvas(page: number): HTMLCanvasElement | undefined;
	scrollToPage(page: number, smooth: boolean): void;
	scrollToMark(mark: HTMLElement): void;
};

export type ViewerDeps = {
	view: ViewerView;
	/** Loads the PDF engine and answers its opener (S15: the component imports it lazily). */
	loadEngine(): Promise<(blob: Blob) => Promise<PdfRenderer>>;
	/** The localized message for a page that could not be rendered. */
	renderFailed(): string;
};

export function createViewer(deps: ViewerDeps, wrap: (state: ViewerState) => ViewerState = (state) => state) {
	const { view } = deps;
	const state = wrap({
		previewOpen: false,
		previewUrl: '',
		openableInTab: false,
		protectedPreview: false,
		previewFilename: '',
		previewError: '',
		failure: null,
		pageCount: 0,
		pageNumber: 1,
		rotation: 0,
		fitMode: 'page',
		zoom: 1,
		stageBox: { width: 0, height: 0 },
		pageSizes: [],
		compactLayout: false,
		railOpen: false,
		searchOpen: false,
		searchQuery: '',
		searchPages: null,
		searchReading: false,
		searchFailed: false,
		searchTruncated: false,
		matches: [],
		matchIndex: 0,
	});

	/** The active engine, replaced on every open and destroyed on close or unmount. */
	let pdfEngine: PdfRenderer | null = null;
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
	/** Set while the stage still has to scroll to the current match, painted or not. */
	let revealPending = false;
	/**
	 * The scale key already painted per page, so an unchanged page is never repainted. Each
	 * render stores its own object: a replaced or released one no longer owns the page.
	 */
	const renderedSheets = new Map<number, { key: string }>();
	const renderedThumbs = new Map<number, { key: string }>();
	const nearSheets = new Set<number>();
	const nearThumbs = new Set<number>();

	const hasDocument = (): boolean => state.pageSizes.length > 0;

	/** One page's own fit scale, so mixed page sizes all fit the stage (S4). */
	function layout(page: number): { scale: number; width: number; height: number } | undefined {
		const size = state.pageSizes[page - 1];
		if (!size) return undefined;

		const scale = computePreviewScale({
			fitMode: state.fitMode,
			pageWidth: size.width,
			pageHeight: size.height,
			stageWidth: state.stageBox.width,
			stageHeight: state.stageBox.height,
			zoom: state.zoom,
		});

		return { scale, width: size.width * scale, height: size.height * scale };
	}

	function updateStageBox(): void {
		const next = view.measureStage();
		const current = state.stageBox;
		if (next.width === current.width && next.height === current.height) return;

		state.stageBox = next;
	}

	/** Paints one sheet at the current rotation and scale unless it already is (S4). */
	async function renderSheet(page: number): Promise<void> {
		const engine = pdfEngine;
		const box = layout(page);
		const canvas = view.sheetCanvas(page);
		const textLayer = view.textLayer(page);

		if (!engine || !box || !(box.scale > 0) || !canvas || !textLayer) return;

		const turn = state.rotation;
		const key = `${turn}:${box.scale}`;
		if (renderedSheets.get(page)?.key === key) return;

		const token = renderToken;
		const own = { key };
		renderedSheets.set(page, own);

		try {
			await engine.render(page, turn, box.scale, canvas, textLayer);
		} catch {
			if (token !== renderToken || engine !== pdfEngine || renderedSheets.get(page) !== own) return;
			renderedSheets.delete(page);
			state.previewError = deps.renderFailed();

			return;
		}

		if (token !== renderToken || engine !== pdfEngine) return;
		// The page may have scrolled out while its bitmap was being painted.
		if (!nearSheets.has(page)) releaseSheet(page);
		else if (renderedSheets.get(page) === own) highlightPage(page);
	}

	function cancelRender(canvas: HTMLCanvasElement | undefined): void {
		if (canvas) pdfEngine?.cancel(canvas);
	}

	/** Frees an off-screen page's bitmap so a long document keeps only what is on screen (S4). */
	function releaseSheet(page: number): void {
		cancelRender(view.sheetCanvas(page));
		releasePageCanvas(view.sheetCanvas(page), view.textLayer(page));
		renderedSheets.delete(page);
	}

	/** Paints one rail thumbnail; a thumbnail failure never interrupts reading the pages. */
	async function renderThumb(page: number): Promise<void> {
		const engine = pdfEngine;
		const size = state.pageSizes[page - 1];
		const canvas = view.thumbCanvas(page);

		if (!engine || !size || !(size.width > 0) || !canvas) return;

		const scale = RAIL_THUMB_WIDTH / size.width;
		const turn = state.rotation;
		const key = `${turn}:${scale}`;
		if (renderedThumbs.get(page)?.key === key) return;

		const token = renderToken;
		const own = { key };
		renderedThumbs.set(page, own);

		try {
			await engine.render(page, turn, scale, canvas, null);
		} catch {
			if (token !== renderToken || engine !== pdfEngine || renderedThumbs.get(page) !== own) return;
			renderedThumbs.delete(page);

			return;
		}

		if (token !== renderToken || engine !== pdfEngine) return;
		if (!nearThumbs.has(page)) releaseThumb(page);
	}

	/** Frees a thumbnail that left the rail; its frame keeps its own size. */
	function releaseThumb(page: number): void {
		cancelRender(view.thumbCanvas(page));
		releasePageCanvas(view.thumbCanvas(page), null);
		renderedThumbs.delete(page);
	}

	function refreshSheets(): void {
		for (const page of nearSheets) void renderSheet(page);
	}

	function refreshThumbs(): void {
		for (const page of nearThumbs) void renderThumb(page);
	}

	function sheetVisible(page: number, visible: boolean): void {
		if (visible) {
			nearSheets.add(page);
			void renderSheet(page);
		} else {
			nearSheets.delete(page);
			releaseSheet(page);
		}
	}

	function thumbVisible(page: number, visible: boolean): void {
		if (visible) {
			nearThumbs.add(page);
			void renderThumb(page);
		} else {
			nearThumbs.delete(page);
			releaseThumb(page);
		}
	}

	function keepCurrentPageVisible(): void {
		void view.tick().then(() => view.scrollToPage(state.pageNumber, false));
	}

	function scrolled(position: { pageTops: number[]; scrollTop: number; viewportHeight: number }): void {
		const next = previewPageFromScroll(position);
		if (next !== state.pageNumber) state.pageNumber = next;
	}

	function goToPage(page: number, smooth = true): void {
		const next = clampPage(page, state.pageCount);
		state.pageNumber = next;
		view.scrollToPage(next, smooth);
	}

	function previousPage(): void {
		if (!hasDocument()) return;
		goToPage(state.pageNumber - 1);
	}

	function nextPage(): void {
		if (!hasDocument()) return;
		goToPage(state.pageNumber + 1);
	}

	function applyZoom(next: number): void {
		const clamped = Math.min(PREVIEW_MAX_ZOOM, Math.max(PREVIEW_MIN_ZOOM, next));
		if (clamped === state.zoom) return;

		state.zoom = clamped;
		keepCurrentPageVisible();
	}

	function zoomIn(): void {
		applyZoom(stepPreviewZoom(state.zoom, 1));
	}

	function zoomOut(): void {
		applyZoom(stepPreviewZoom(state.zoom, -1));
	}

	function setFitMode(mode: PreviewFitMode): void {
		if (state.fitMode === mode && state.zoom === 1) return;

		state.fitMode = mode;
		state.zoom = 1;
		keepCurrentPageVisible();
	}

	/** Measures every page at one rotation, stopping early when the preview is replaced. */
	async function measureSizes(
		engine: PdfRenderer,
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
		if (!engine || !hasDocument() || rotationPending) return;

		const previewId = previewRequestId;
		const turn = nextRotation(state.rotation);
		rotationPending = true;

		try {
			const sizes = await measureSizes(engine, turn, state.pageCount, previewId);
			if (!sizes || previewId !== previewRequestId || engine !== pdfEngine) return;

			state.rotation = turn;
			state.pageSizes = sizes;
			renderedSheets.clear();
			renderedThumbs.clear();
			await view.tick();
			refreshSheets();
			refreshThumbs();
			keepCurrentPageVisible();
		} catch {
			if (previewId !== previewRequestId) return;
			state.previewError = deps.renderFailed();
		} finally {
			rotationPending = false;
		}
	}

	function searchStatus(): SearchStatus {
		if (state.searchFailed) return 'failed';
		if (state.searchPages === null) return 'reading';
		if (!state.searchPages.some((items) => items.some((item) => item.str.trim() !== ''))) return 'no_text';

		return state.searchQuery.trim() !== '' && state.matches.length === 0 ? 'no_results' : 'ready';
	}

	/** Puts the current matches on one page's text layer; a released layer has nothing to mark. */
	function highlightPage(page: number): void {
		const layer = view.textLayer(page);
		const items = state.searchPages?.[page - 1];
		if (!layer || !items) return;

		const current = state.matches[state.matchIndex];
		const mark = highlightMatches(
			Array.from(layer.querySelectorAll<HTMLElement>('[data-text-item]')),
			items,
			state.matches.filter((match) => match.page === page),
			current,
		);

		if (mark && revealPending) {
			revealPending = false;
			view.scrollToMark(mark);
		}
	}

	/** Highlights every painted page and brings the current match into view. */
	function showMatch(): void {
		const match = state.matches[state.matchIndex];
		revealPending = Boolean(match);
		for (const page of view.textLayerPages()) highlightPage(page);
		// Not painted yet: scroll to its page, and the paint reveals the mark.
		if (match && revealPending) goToPage(match.page, false);
	}

	function updateMatches(): void {
		state.matches = state.searchPages ? findMatches(state.searchPages, state.searchQuery) : [];
		state.matchIndex = 0;
		showMatch();
	}

	function setSearchQuery(value: string | null): void {
		state.searchQuery = value ?? '';
		updateMatches();
	}

	function stepMatch(direction: 1 | -1): void {
		const total = state.matches.length;
		if (total === 0) return;

		state.matchIndex = (state.matchIndex + direction + total) % total;
		showMatch();
	}

	/** Reads every page once per document; a replaced or closed preview drops the result. */
	async function readDocumentText(): Promise<void> {
		const engine = pdfEngine;
		if (!engine || state.searchReading || state.searchPages) return;

		const token = renderToken;
		state.searchReading = true;
		state.searchFailed = false;

		try {
			const read = await readSearchPages(
				state.pageCount,
				(page) => engine.text(page),
				() => token === renderToken && engine === pdfEngine,
			);
			if (!read) return;

			state.searchTruncated = read.truncated;
			state.searchPages = read.pages;
			state.searchReading = false;
			updateMatches();
		} catch {
			if (token !== renderToken || engine !== pdfEngine) return;
			state.searchReading = false;
			state.searchFailed = true;
		}
	}

	/** Answers whether the find bar opened: without a document there is nothing to search. */
	function openSearch(): boolean {
		if (!hasDocument()) return false;

		state.searchOpen = true;
		state.railOpen = false;
		void readDocumentText();

		return true;
	}

	function closeSearch(): void {
		state.searchOpen = false;
		state.searchQuery = '';
		updateMatches();
	}

	function resetSearch(): void {
		state.searchOpen = false;
		state.searchQuery = '';
		state.searchPages = null;
		state.searchReading = false;
		state.searchFailed = false;
		state.searchTruncated = false;
		state.matches = [];
		state.matchIndex = 0;
		revealPending = false;
	}

	/** The rail opens over the stage in the compact layout only (S3). */
	function toggleRail(): boolean {
		if (!state.compactLayout) return false;

		state.railOpen = !state.railOpen;

		return true;
	}

	function closeRail(): void {
		state.railOpen = false;
	}

	/** A layout switch never leaves the narrow rail open or remembered. */
	function setCompact(compact: boolean): void {
		if (state.compactLayout === compact) return;

		state.compactLayout = compact;
		state.railOpen = false;
	}

	function resetDocumentState(): void {
		resetSearch();
		state.pageCount = 0;
		state.pageNumber = 1;
		state.rotation = 0;
		state.fitMode = 'page';
		state.zoom = 1;
		state.pageSizes = [];
		state.stageBox = { width: 0, height: 0 };
		nearSheets.clear();
		nearThumbs.clear();
		renderedSheets.clear();
		renderedThumbs.clear();
		view.clearElements();
	}

	function releasePreviewUrl(): void {
		if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
		previewObjectUrl = null;
		state.previewUrl = '';
		state.openableInTab = false;
		state.protectedPreview = false;
	}

	/** Stops pending renders and destroys the active engine; safe to call repeatedly. */
	async function destroyPreviewEngine(): Promise<void> {
		renderToken += 1;
		view.disconnectObservers();
		const engine = pdfEngine;
		pdfEngine = null;
		if (!engine) return;
		// Not awaited: teardown waits for a stalled render, which must not hold the next preview.
		void engine.destroy().catch(() => { /* Best effort: the dialog is closing. */ });
	}

	/**
	 * Opens the dialog at once on a skeleton (S6), before the document is requested and
	 * before PDF.js starts, so the reader never waits on a blank screen.
	 */
	async function open(): Promise<void> {
		const previewId = ++previewRequestId;

		await destroyPreviewEngine();
		// A close (or a newer open) during the awaited teardown wins: never reopen here.
		if (previewId !== previewRequestId) return;
		releasePreviewUrl();
		resetDocumentState();
		state.previewError = '';
		state.failure = null;
		state.previewFilename = '';
		state.railOpen = false;
		state.previewOpen = true;

		view.showDialog();
		await view.tick();
		if (previewId !== previewRequestId) return;
		updateStageBox();
	}

	async function loadDocument(previewId: number, engine: PdfRenderer): Promise<void> {
		const count = Math.max(0, Math.floor(engine.pageCount));
		if (count === 0) {
			state.previewError = deps.renderFailed();

			return;
		}

		const sizes = await measureSizes(engine, state.rotation, count, previewId);
		if (!sizes || previewId !== previewRequestId || engine !== pdfEngine) return;

		state.pageSizes = sizes;
		state.pageCount = count;
		state.pageNumber = clampPage(1, count);
		await view.tick();
		if (previewId !== previewRequestId || engine !== pdfEngine) return;
		updateStageBox();
		view.observePages();
		refreshSheets();
	}

	/** Takes the generated blob: publishes one object URL, opens PDF.js and paints the pages. */
	async function show(blob: Blob, filename: string, protectedPreview = false): Promise<void> {
		const previewId = previewRequestId;
		if (!state.previewOpen) return;

		releasePreviewUrl();
		const objectUrl = URL.createObjectURL(blob);
		previewObjectUrl = objectUrl;
		state.previewUrl = objectUrl;
		state.protectedPreview = protectedPreview;
		state.openableInTab = !protectedPreview && canOpenInTab(blob);
		state.previewFilename = filename;
		state.previewError = '';

		try {
			const openPdf = await deps.loadEngine();
			if (previewId !== previewRequestId || !state.previewOpen) return;
			const engine = await openPdf(blob);
			if (previewId !== previewRequestId || !state.previewOpen) {
				try { await engine.destroy(); } catch { /* The preview was already closed. */ }

				return;
			}
			pdfEngine = engine;
			renderToken += 1;
			await loadDocument(previewId, engine);
		} catch {
			if (previewId !== previewRequestId) return;
			state.previewError = deps.renderFailed();
		}
	}

	/** Aborts the request in flight and releases the renderer and blob URL. */
	function close(): void {
		runController?.abort();
		previewRequestId++;
		state.previewOpen = false;
		state.previewError = '';
		state.failure = null;
		state.previewFilename = '';
		state.railOpen = false;
		view.disconnectObservers();
		void destroyPreviewEngine();
		releasePreviewUrl();
		resetDocumentState();
	}

	/** One action run's identity and its cancel signal. */
	function startRun(): { signal: AbortSignal; isCurrent(): boolean } {
		const requestId = ++actionRequestId;
		const controller = new AbortController();
		runController = controller;

		return { signal: controller.signal, isCurrent: () => requestId === actionRequestId };
	}

	/** Aborts the current run's request and makes its late outcomes ignored. */
	function cancelRun(): void {
		actionRequestId += 1;
		runController?.abort();
	}

	/** Unmount: nothing in flight may write back, and nothing is left allocated. */
	function destroy(): void {
		previewRequestId++;
		cancelRun();
		runController?.abort();
		state.previewOpen = false;
		state.railOpen = false;
		void destroyPreviewEngine();
		releasePreviewUrl();
	}

	return {
		state, layout, searchStatus, updateStageBox,
		open, show, close, destroy, startRun, cancelRun,
		sheetVisible, thumbVisible, refreshSheets, refreshThumbs,
		scrolled, goToPage, previousPage, nextPage, zoomIn, zoomOut, setFitMode, rotatePage,
		openSearch, closeSearch, setSearchQuery, stepMatch,
		toggleRail, closeRail, setCompact,
	};
}
