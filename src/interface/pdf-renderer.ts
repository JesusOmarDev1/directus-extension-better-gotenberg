import { getDocument, GlobalWorkerOptions, PDFWorker, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDF_WORKER_SOURCE } from './pdf-worker-source.js';

/** PDF points are 72 dpi; CSS pixels are 96 dpi. */
const PDF_TO_CSS_UNITS = 96 / 72;
const MAX_BITMAP_DIMENSION = 8192;
const MAX_BITMAP_PIXELS = 16 * 1024 * 1024;

export type PdfPageSize = { width: number; height: number };

export type PdfRenderer = {
	pageCount: number;
	size(page: number, rotation: number): Promise<PdfPageSize>;
	render(page: number, rotation: number, scale: number, canvas: HTMLCanvasElement, textLayer: HTMLElement): Promise<void>;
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

function createRenderer(documentProxy: PDFDocumentProxy, loadingTask: PDFDocumentLoadingTask, worker: PDFWorker): PdfRenderer {
	const pageCount = documentProxy.numPages;
	let destroyed = false;
	let destroyPromise: Promise<void> | null = null;
	let renderToken = 0;
	let activeRenderTask: RenderTask | null = null;
	let activeTextLayer: TextLayer | null = null;
	let activeWork: Promise<void> = Promise.resolve();

	const ensureAlive = (): void => {
		if (destroyed) throw new Error('The PDF renderer was destroyed.');
	};

	const cancelActive = (): void => {
		if (activeRenderTask) {
			try {
				activeRenderTask.cancel();
			} catch {
				// A task that already finished has nothing left to cancel.
			}
			activeRenderTask = null;
		}

		if (activeTextLayer) {
			try {
				activeTextLayer.cancel();
			} catch {
				// A text layer that already finished has nothing left to cancel.
			}
			activeTextLayer = null;
		}
	};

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

	async function drawTextLayer(token: number, pdfPage: PDFPageProxy, viewport: PageViewport, container: HTMLElement): Promise<void> {
		if (destroyed || token !== renderToken) return;

		container.replaceChildren();
		container.classList.add('textLayer', 'pdf-studio-text-layer');
		container.style.setProperty('--scale-factor', String(viewport.scale));
		container.style.setProperty('--user-unit', String(viewport.userUnit ?? 1));
		container.removeAttribute('data-main-rotation');

		const textContent = await pdfPage.getTextContent();
		if (destroyed || token !== renderToken) return;

		const textLayer = new TextLayer({ textContentSource: textContent, container, viewport });
		activeTextLayer = textLayer;
		try {
			await textLayer.render();
		} catch (error) {
			if (destroyed || token !== renderToken) return;
			throw error;
		} finally {
			if (activeTextLayer === textLayer) activeTextLayer = null;
		}
	}

	async function drawPage(
		token: number,
		page: number,
		rotation: number,
		scale: number,
		canvas: HTMLCanvasElement,
		textLayer: HTMLElement,
	): Promise<void> {
		const pdfPage = await documentProxy.getPage(page);
		if (destroyed || token !== renderToken) return;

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
		activeRenderTask = renderTask;
		try {
			await renderTask.promise;
		} catch (error) {
			if (destroyed || token !== renderToken) return;
			throw error;
		} finally {
			if (activeRenderTask === renderTask) activeRenderTask = null;
		}

		if (destroyed || token !== renderToken) return;
		await drawTextLayer(token, pdfPage, viewport, textLayer);
	}

	function render(page: number, rotation: number, scale: number, canvas: HTMLCanvasElement, textLayer: HTMLElement): Promise<void> {
		if (destroyed) return Promise.reject(new Error('The PDF renderer was destroyed.'));

		let requestedRotation: number;
		try {
			requestedRotation = validateRotation(rotation);
			validatePageNumber(page, pageCount);
			validateScale(scale);
		} catch (error) {
			return Promise.reject(error);
		}

		const token = ++renderToken;
		cancelActive();
		const previous = activeWork;

		const run = async (): Promise<void> => {
			await previous.catch(() => {});
			if (destroyed || token !== renderToken) return;
			await drawPage(token, page, requestedRotation, scale, canvas, textLayer);
		};

		activeWork = run();

		return activeWork;
	}

	function destroy(): Promise<void> {
		if (destroyPromise) return destroyPromise;

		destroyed = true;
		renderToken++;
		cancelActive();
		const pending = activeWork.catch(() => {});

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

	return { pageCount, size, render, destroy };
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
