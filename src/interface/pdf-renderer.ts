import { getDocument, GlobalWorkerOptions, PDFWorker, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDF_WORKER_SOURCE } from './pdf-worker-source.js';
import { createRenderQueue } from './render-queue.ts';
import type { TextItem } from './search.ts';

/** PDF points are 72 dpi; CSS pixels are 96 dpi. */
const PDF_TO_CSS_UNITS = 96 / 72;
const MAX_BITMAP_DIMENSION = 8192;
const MAX_BITMAP_PIXELS = 16 * 1024 * 1024;

export type PdfPageSize = { width: number; height: number };

export type PdfRenderer = {
	pageCount: number;
	/** The page's text items, in the order the text layer numbers its elements (S23). */
	text(page: number): Promise<TextItem[]>;
	size(page: number, rotation: number): Promise<PdfPageSize>;
	/**
	 * Paints one page into its own canvas. `textLayer` is `null` for the rail thumbnails,
	 * which need pixels only; every page of a continuous scroll keeps its own canvas and
	 * text layer, so rendering one page never cancels another page's work (S4).
	 */
	render(page: number, rotation: number, scale: number, canvas: HTMLCanvasElement, textLayer: HTMLElement | null): Promise<void>;
	/** Drops the canvas's queued or running render, which then resolves without painting. */
	cancel(canvas: HTMLCanvasElement): void;
	destroy(): Promise<void>;
};

function validateRotation(rotation: number): number {
	if (!Number.isFinite(rotation) || rotation % 90 !== 0) {
		throw new Error('Rotation must be a finite multiple of 90 degrees.');
	}

	return ((rotation % 360) + 360) % 360;
}

function validatePageNumber(page: number, pageCount: number): void {
	if (!Number.isInteger(page) || page < 1 || page > pageCount) {
		throw new Error(`Page ${page} is out of range 1..${pageCount}.`);
	}
}

function validateScale(scale: number): void {
	if (!Number.isFinite(scale) || scale <= 0) {
		throw new Error('Render scale must be a positive number.');
	}
}

function pageRotation(page: PDFPageProxy, rotation: number): number {
	return validateRotation((page.rotate ?? 0) + rotation);
}

function readDevicePixelRatio(): number {
	const ratio = globalThis.devicePixelRatio;

	return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/**
 * The pixel ratio for the backing canvas: DPR-aware, but never beyond the bounded
 * dimension or area ceilings so high zoom on a dense display cannot exhaust canvas memory.
 */
function bitmapRatio(cssWidth: number, cssHeight: number): number {
	const width = Math.max(cssWidth, 1);
	const height = Math.max(cssHeight, 1);
	const areaLimit = Math.sqrt(MAX_BITMAP_PIXELS / (width * height));
	const dimensionLimit = Math.min(MAX_BITMAP_DIMENSION / width, MAX_BITMAP_DIMENSION / height);

	return Math.min(readDevicePixelRatio(), areaLimit, dimensionLimit);
}

function createWorkerUrl(): string {
	const workerBlob = new Blob([PDF_WORKER_SOURCE], { type: 'text/javascript' });

	return URL.createObjectURL(workerBlob);
}

function releaseWorkerUrl(url: string | null): void {
	if (!url) return;

	try {
		URL.revokeObjectURL(url);
	} catch {
		// Revoking an already-released or unavailable URL is not an error worth surfacing.
	}
}

/** What one page's in-flight work owns, so superseding a page cancels only that page. */
function createRenderer(documentProxy: PDFDocumentProxy, loadingTask: PDFDocumentLoadingTask, worker: PDFWorker): PdfRenderer {
	const pageCount = documentProxy.numPages;
	let destroyed = false;
	let destroyPromise: Promise<void> | null = null;
	let tokenCounter = 0;
	type Slot = { canvas: HTMLCanvasElement; token: number; renderTask: RenderTask | null; textLayer: TextLayer | null };
	// Keyed by the canvas, not the page: the sheet and the rail thumbnail of one page are
	// two targets and must never cancel each other's in-flight render (S9).
	const slots = new Map<HTMLCanvasElement, Slot>();
	const queue = createRenderQueue();

	const ensureAlive = (): void => {
		if (destroyed) throw new Error('The PDF renderer was destroyed.');
	};

	const cancelWork = (slot: { renderTask: RenderTask | null; textLayer: TextLayer | null }): void => {
		if (slot.renderTask) {
			try {
				slot.renderTask.cancel();
			} catch {
				// A task that already finished has nothing left to cancel.
			}
			slot.renderTask = null;
		}

		if (slot.textLayer) {
			try {
				slot.textLayer.cancel();
			} catch {
				// A text layer that already finished has nothing left to cancel.
			}
			slot.textLayer = null;
		}
	};

	/**
	 * A render is still current only while it owns the page's live slot (S4).
	 *
	 * The slot object itself is a snapshot: superseding a render replaces the map entry, so
	 * comparing the snapshot's own token would always pass and let a cancelled task reject
	 * with a rendering cancellation that is not a failure.
	 */
	const isCurrent = (slot: { canvas: HTMLCanvasElement }, token: number): boolean => !destroyed && slots.get(slot.canvas)?.token === token;

	async function size(page: number, rotation: number): Promise<PdfPageSize> {
		ensureAlive();
		const requestedRotation = validateRotation(rotation);
		validatePageNumber(page, pageCount);

		const pdfPage = await documentProxy.getPage(page);
		ensureAlive();
		const viewport = pdfPage.getViewport({
			scale: PDF_TO_CSS_UNITS,
			rotation: pageRotation(pdfPage, requestedRotation),
		});

		return { width: viewport.width, height: viewport.height };
	}


	async function text(page: number): Promise<TextItem[]> {
		ensureAlive();
		validatePageNumber(page, pageCount);

		const pdfPage = await documentProxy.getPage(page);
		const content = await pdfPage.getTextContent();
		ensureAlive();

		return content.items.flatMap((item) => ('str' in item ? [{ str: item.str, eol: item.hasEOL }] : []));
	}

	async function drawTextLayer(slot: Slot, token: number, pdfPage: PDFPageProxy, viewport: PageViewport, container: HTMLElement): Promise<void> {
		if (!isCurrent(slot, token)) return;

		container.replaceChildren();
		container.classList.add('textLayer', 'pdf-studio-text-layer');
		container.style.setProperty('--scale-factor', String(viewport.scale));
		container.style.setProperty('--user-unit', String(viewport.userUnit ?? 1));
		container.removeAttribute('data-main-rotation');

		const textContent = await pdfPage.getTextContent();
		if (!isCurrent(slot, token)) return;

		const textLayer = new TextLayer({ textContentSource: textContent, container, viewport });
		slot.textLayer = textLayer;
		try {
			await textLayer.render();
			for (const [item, element] of textLayer.textDivs.entries()) element.setAttribute('data-text-item', String(item));
		} catch (error) {
			if (!isCurrent(slot, token)) return;
			throw error;
		} finally {
			if (slot.textLayer === textLayer) slot.textLayer = null;
		}
	}

	async function drawPage(
		slot: Slot,
		token: number,
		page: number,
		rotation: number,
		scale: number,
		canvas: HTMLCanvasElement,
		textLayer: HTMLElement | null,
	): Promise<void> {
		const pdfPage = await documentProxy.getPage(page);
		if (!isCurrent(slot, token)) return;

		const viewport = pdfPage.getViewport({
			scale: scale * PDF_TO_CSS_UNITS,
			rotation: pageRotation(pdfPage, rotation),
		});
		const ratio = bitmapRatio(viewport.width, viewport.height);

		canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
		canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
		canvas.style.width = `${viewport.width}px`;
		canvas.style.height = `${viewport.height}px`;

		const renderTask = pdfPage.render({
			canvas,
			viewport,
			transform: [ratio, 0, 0, ratio, 0, 0],
		});
		slot.renderTask = renderTask;
		try {
			await renderTask.promise;
		} catch (error) {
			if (!isCurrent(slot, token)) return;
			throw error;
		} finally {
			if (slot.renderTask === renderTask) slot.renderTask = null;
		}

		if (!isCurrent(slot, token)) return;
		if (!textLayer) return;
		await drawTextLayer(slot, token, pdfPage, viewport, textLayer);
	}

	function render(page: number, rotation: number, scale: number, canvas: HTMLCanvasElement, textLayer: HTMLElement | null): Promise<void> {
		if (destroyed) return Promise.reject(new Error('The PDF renderer was destroyed.'));

		let requestedRotation: number;
		try {
			requestedRotation = validateRotation(rotation);
			validatePageNumber(page, pageCount);
			validateScale(scale);
		} catch (error) {
			return Promise.reject(error);
		}

		const token = ++tokenCounter;
		const previousSlot = slots.get(canvas);
		if (previousSlot) cancelWork(previousSlot);
		const slot: Slot = { canvas, token, renderTask: null, textLayer: null };
		slots.set(canvas, slot);
		// Each page keeps its own token: a newer render of another page never drops this one.
		return queue.add(async () => {
			if (!isCurrent(slot, token)) return;
			await drawPage(slot, token, page, requestedRotation, scale, canvas, textLayer);
		});
	}

	function cancel(canvas: HTMLCanvasElement): void {
		const slot = slots.get(canvas);
		if (!slot) return;

		cancelWork(slot);
		slots.delete(canvas);
	}

	function destroy(): Promise<void> {
		if (destroyPromise) return destroyPromise;

		destroyed = true;
		for (const slot of slots.values()) cancelWork(slot);
		slots.clear();
		const pending = queue.idle();

		destroyPromise = (async () => {
			await pending;
			try {
				await loadingTask.destroy();
			} catch {
				// Cleanup continues to the explicit worker disposal below.
			}
			try {
				worker.destroy();
			} catch {
				// A worker that is already gone needs no second disposal.
			}
		})();

		return destroyPromise;
	}

	return { pageCount, size, text, render, cancel, destroy };
}

/**
 * Opens one PDF for the Studio preview (S1).
 *
 * Each document owns a per-document PDFWorker loaded from the locally generated legacy
 * worker source through a same-origin Blob module Worker, so closing a preview disposes its
 * own worker instead of sharing a global port across documents.
 */
export async function openPdf(blob: Blob): Promise<PdfRenderer> {
	const data = new Uint8Array(await blob.arrayBuffer());
	const workerUrl = createWorkerUrl();
	let workerUrlReleased = false;
	const releaseUrl = (): void => {
		if (workerUrlReleased) return;
		workerUrlReleased = true;
		releaseWorkerUrl(workerUrl);
	};
	let worker: PDFWorker | null = null;
	let loadingTask: PDFDocumentLoadingTask | null = null;

	try {
		GlobalWorkerOptions.workerSrc = workerUrl;
		worker = new PDFWorker();
		await worker.promise;
		releaseUrl();
		loadingTask = getDocument({ data, worker });
		const documentProxy = await loadingTask.promise;

		return createRenderer(documentProxy, loadingTask, worker);
	} catch (error) {
		try {
			await loadingTask?.destroy();
		} catch {
			// The loading task may never have reached its transport.
		}
		try {
			worker?.destroy();
		} catch {
			// The worker may never have been initialized.
		}
		releaseUrl();
		throw error;
	}
}
