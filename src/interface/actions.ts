import { requestDownload } from '../shared/http/download.ts';
import type { ApiClient, ApiResponse, DownloadError } from '../shared/http/download.ts';

export function isReadyForRecordActions(collection: string, primaryKey: string | number | null | undefined): boolean {
	return collection !== '' && primaryKey !== null && primaryKey !== undefined && String(primaryKey) !== '' && String(primaryKey) !== '+';
}

/**
 * The authenticated endpoint URL for one record (S3).
 *
 * No template query is sent: the server resolves the template configured on the
 * collection and answers a localized error when it is missing.
 */
export function endpointUrl(basePath: string, action: 'preview' | 'document', collection: string, id: string): string {
	const base = basePath.replace(/\/$/, '');

	return `${base}/pdf-studio/${action}/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`;
}

/** The rotation angles the preview cycles through, in degrees. */
export type PreviewRotation = 0 | 90 | 180 | 270;

/** How the preview picks its base scale before the zoom multiplier applies. */
export type PreviewFitMode = 'page' | 'width';

export const PREVIEW_MIN_ZOOM = 0.5;
export const PREVIEW_MAX_ZOOM = 4;
export const PREVIEW_ZOOM_STEP = 1.25;
/** Keeps rounding from turning fit into a one-pixel scrollbar. */
export const PREVIEW_FIT_MARGIN_PX = 0.5;

/** Snaps any degree value into the four right angles the viewer supports. */
export function normalizeRotation(rotation: number): PreviewRotation {
	const turns = Number.isFinite(rotation) ? Math.round(rotation / 90) : 0;

	return ((((turns * 90) % 360) + 360) % 360) as PreviewRotation;
}

/** One 90-degree step clockwise. */
export function nextRotation(rotation: number): PreviewRotation {
	return normalizeRotation(normalizeRotation(rotation) + 90);
}

/** Keeps the current page inside 1..pageCount; an unloaded document stays on page 1. */
export function clampPage(page: number, pageCount: number): number {
	const total = Number.isFinite(pageCount) ? Math.max(0, Math.floor(pageCount)) : 0;

	if (total === 0) return 1;

	const current = Number.isFinite(page) ? Math.floor(page) : 1;

	return Math.min(total, Math.max(1, current));
}

/**
 * The page the reader is on at a stage scroll offset (S4).
 *
 * A page counts as reached once its top passed a third of the viewport below the stage
 * top, so the current page follows the scroll position while the previous one is still on
 * screen. `pageTops` are content coordinates relative to the scroll container top.
 */
export function previewPageFromScroll(input: { pageTops: number[]; scrollTop: number; viewportHeight: number }): number {
	const { pageTops, scrollTop, viewportHeight } = input;

	if (pageTops.length === 0) return 1;

	const safeScroll = Number.isFinite(scrollTop) ? scrollTop : 0;
	const safeHeight = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
	const threshold = safeScroll + safeHeight / 3;
	let page = 1;

	for (const [index, top] of pageTops.entries()) {
		if (!(top < threshold)) break;
		page = index + 1;
	}

	return page;
}

/** The actions a preview keypress may trigger (S5). */
export type PreviewShortcut = 'prev' | 'next' | 'zoom_in' | 'zoom_out' | 'escape' | 'find';

/**
 * Maps a keydown onto a preview action (S5), or `null` when the browser keeps the key.
 *
 * Ctrl/Cmd+F searches the document (S23). Every other modifier combination is left alone on
 * purpose: it belongs to the browser and to Studio's own shortcuts, never to the preview.
 */
export function previewShortcut(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }): PreviewShortcut | null {
	if (event.ctrlKey || event.metaKey) {
		return !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f' ? 'find' : null;
	}
	if (event.altKey) return null;

	switch (event.key) {
		case 'ArrowLeft': return 'prev';
		case 'ArrowRight': return 'next';
		case '+':
		case '=': return 'zoom_in';
		case '-': return 'zoom_out';
		case 'Escape': return 'escape';
		default: return null;
	}
}

/**
 * Drops one page's painted bitmap and text layer (S4).
 *
 * A long document scrolls past many pages, so an off-screen page keeps no bitmap: its
 * backing store goes to zero and its inline size is dropped, leaving the sheet frame —
 * which has its own fixed size — in charge of the layout. The page repaints when it comes
 * back, because the caller also forgets which scale it had painted.
 */
export function releasePageCanvas(
	canvas: { width: number; height: number; style: { width: string; height: string } } | null | undefined,
	textLayer: { replaceChildren(): void } | null | undefined,
): void {
	if (canvas) {
		canvas.width = 0;
		canvas.height = 0;
		canvas.style.width = '';
		canvas.style.height = '';
	}

	textLayer?.replaceChildren();
}

/**
 * The CSS scale of one rendered page at the current stage box (S51, S4).
 *
 * `size(page, rotation)` already returns CSS pixels at scale 1, so the fit is the
 * available box divided by the rotated page box; `zoom` multiplies that fit. The
 * preview calls this once per page so every sheet in the continuous scroll fits the
 * stage at the current zoom even when page sizes differ.
 */
export function computePreviewScale(input: {
	fitMode: PreviewFitMode;
	pageWidth: number;
	pageHeight: number;
	stageWidth: number;
	stageHeight: number;
	zoom: number;
}): number {
	const { fitMode, pageWidth, pageHeight, stageWidth, stageHeight, zoom } = input;

	if (!(pageWidth > 0) || !(pageHeight > 0) || !(stageWidth > 0) || !(stageHeight > 0)) return 0;
	if (!(zoom > 0)) return 0;

	const widthScale = Math.max(0, stageWidth - PREVIEW_FIT_MARGIN_PX) / pageWidth;
	const heightScale = Math.max(0, stageHeight - PREVIEW_FIT_MARGIN_PX) / pageHeight;
	const fit = fitMode === 'width' ? widthScale : Math.min(widthScale, heightScale);

	return Math.max(0, fit) * zoom;
}

/**
 * The content box available to the pages inside the stage (S9, S51).
 *
 * Width removes only the stage's horizontal padding, like a scrollbar-aware
 * `clientWidth` minus padding. Height also removes the pages list bottom reserve,
 * so fit-to-page leaves the pages above the floating dock and a single page never
 * produces a scrollbar.
 */
export function previewStageBox(input: {
	clientWidth: number;
	clientHeight: number;
	paddingLeft?: number;
	paddingRight?: number;
	paddingTop?: number;
	paddingBottom?: number;
	pagesPaddingBottom?: number;
}): { width: number; height: number } {
	const size = (value: number | undefined): number => (Number.isFinite(value) ? Math.max(0, value as number) : 0);

	return {
		width: Math.max(0, size(input.clientWidth) - size(input.paddingLeft) - size(input.paddingRight)),
		height: Math.max(
			0,
			size(input.clientHeight) - size(input.paddingTop) - size(input.paddingBottom) - size(input.pagesPaddingBottom),
		),
	};
}

/** The toolbar percentage: the effective page scale, never printing `0%`. */
export function previewZoomPercent(scale: number): number {
	return Number.isFinite(scale) ? Math.max(1, Math.round(scale * 100)) : 1;
}

/** One zoom step, rounded to whole percentages and clamped to the supported range. */
export function stepPreviewZoom(zoom: number, direction: 1 | -1): number {
	const current = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
	const stepped = direction > 0 ? current * PREVIEW_ZOOM_STEP : current / PREVIEW_ZOOM_STEP;
	const rounded = Math.round(stepped * 100) / 100;

	return Math.min(PREVIEW_MAX_ZOOM, Math.max(PREVIEW_MIN_ZOOM, rounded));
}

/** Only a PDF is safe to open as its own Studio-origin page (S27). */
export function canOpenInTab(blob: Blob): boolean {
	return blob.type.split(';')[0] === 'application/pdf';
}

export type ItemAction = 'preview' | 'download';

export class ItemActionError extends Error {
	readonly reason: 'unsaved' | 'action-failed';
	/** The HTTP status the endpoint answered, when the client exposed one. */
	readonly status: number | null;
	/** The localized endpoint message, when the failure carried a JSON error body. */
	readonly serverMessage: string | null;

	constructor(
		reason: 'unsaved' | 'action-failed',
		status: number | null = null,
		serverMessage: string | null = null,
		cause?: unknown,
	) {
		super(reason, { cause });
		this.reason = reason;
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

/**
 * Requests the generated PDF for one record (S3).
 *
 * The server resolves the template configured on the collection; no template query is
 * sent and no template list is loaded. A missing or unreadable configuration comes back
 * as the endpoint's localized message, kept on the typed failure.
 */
export async function requestItemDocument(
	api: ApiClient,
	request: {
		collection: string;
		id: string;
		/** The resolved UI locale, sent as `Directus-Locale` (S22). */
		locale?: string | null;
		/** Cancels the request, which also stops the server's work (S18). */
		signal?: AbortSignal;
		/** Asks for the unencrypted copy the preview dialog shows. */
		preview?: boolean;
		/** The chosen language; empty sends none, so the template's own applies (S17). */
		language?: string;
	},
): Promise<{ response: ApiResponse }> {
	if (!request.id || request.id === '+') throw new ItemActionError('unsaved');

	try {
		const url = endpointUrl('', 'document', request.collection, request.id);

		const query = [request.preview && 'output=preview', request.language && `lang=${encodeURIComponent(request.language)}`]
			.filter(Boolean)
			.join('&');

		return { response: await requestDownload(api, query === '' ? url : `${url}?${query}`, request) };
	} catch (error) {
		const failure = error as DownloadError;

		throw new ItemActionError('action-failed', failure.status, failure.serverMessage, failure.cause);
	}
}

type Queryable = { querySelector(selector: string): unknown } | null | undefined;

/** `v-button` puts plain attributes on its wrapper, so the rail state goes on the inner button. */
export function markRailToggle(toggle: Queryable, open: boolean, railId: string): void {
	const button = toggle?.querySelector('button') as { setAttribute(name: string, value: string): void } | null | undefined;

	button?.setAttribute('aria-expanded', String(open));
	button?.setAttribute('aria-controls', railId);
}

/** Moves focus into an opened rail (the current page) or back to its toggle once closed. */
export function focusRail(open: boolean, toggle: Queryable, rail: Queryable): void {
	const target = open
		? rail?.querySelector('[aria-current="true"]') ?? rail?.querySelector('button')
		: toggle?.querySelector('button');

	(target as { focus(): void } | null | undefined)?.focus();
}
