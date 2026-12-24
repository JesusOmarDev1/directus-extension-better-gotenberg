import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
	assertE2EConfig,
	closeStudioDrawers,
	E2E_EMAIL,
	E2E_PASSWORD,
	E2E_URL,
	loginApi,
	loginApiWith,
	createApi,
	createReadOnlyApiUser,
	countFilesAndFolders,
	createTemplate,
	deleteTemplate,
	ensureSettings,
	firstThemeId,
	getCollectionEnabled,
	getCollectionTemplate,
	getMe,
	setCollectionEnabled,
	setCollectionTemplate,
	setLanguage,
	uniqueTag,
} from './support.js';

/**
 * S25: real-browser E2E against a disposable Directus 12 host.
 *
 * The suite uses `pdf_templates` as its source collection (two template rows are
 * both records and templates), so it needs no schema mutation beyond the extension
 * initialization and cleans up every row it creates. It verifies the collection
 * assignment, sidebar merged/ZIP downloads, localized copy, endpoint error surfacing
 * and that Directus Files/Folders counts do not move.
 *
 * The item preview (S1, S2, S3, S50) is the paged PDF.js viewer: one active page
 * canvas rendered from the authenticated PDF response, a local worker packaged with
 * the bundle, a selectable text layer, and the Directus toolbar (zoom, page and width
 * fit, rotation, page navigation, download and open-tab) over the same downloaded
 * bytes. The assertions sample real painted pixels in the browser at the reported
 * 320x719 viewport, device pixel ratio 2 and Chromium site isolation.
 */

let token;
let api;
let browser;
let context;
let page;
let originalLanguage;
let originalFieldOptions;
let fieldOptionsCaptured = false;
let themeId;
let tag;
let e2eTemplates;
let previewTemplates;
let singleTemplate;
let originalCollectionTemplates;
let collectionTemplatesCaptured = false;
let originalCollectionEnabled;
let collectionEnabledCaptured = false;
let baseline;
let downloads;

const A4_PORTRAIT_RATIO = 210 / 297;
const A4_LANDSCAPE_RATIO = 297 / 210;
const STAGE_GRAY = [82, 86, 89];
const PREVIEW_BUTTON = /Vista previa|Preview/;
const CLOSE_PREVIEW_BUTTON = /Cerrar vista previa|Close preview/;
const ZOOM_IN_BUTTON = /Acercar|Zoom in/;
const ZOOM_OUT_BUTTON = /Alejar|Zoom out/;
const FIT_PAGE_BUTTON = /Ajustar a la página|Fit page/;
const CSP_VIOLATION = /content security policy|refused to|worker-src|script-src|unsafe-eval/i;
const TEXT_MARKER_SPACE = /\s+/g;

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Dismisses the disposable host's startup modals (license key, project owner). */
async function dismissLicenseModal(targetPage = page) {
	await targetPage.waitForTimeout(500);
	for (let attempt = 0; attempt < 8; attempt += 1) {
		let clicked = false;
		for (const text of ['Skip', 'Remind Later']) {
			const button = targetPage.locator('#dialog-outlet button', { hasText: text }).first();
			if ((await button.count()) > 0 && (await button.isVisible().catch(() => false))) {
				await button.click({ timeout: 3000 }).catch(() => {});
				await targetPage.waitForTimeout(400);
				clicked = true;
				break;
			}
		}
		if (!clicked) break;
	}
}

/** Clears the startup modal and the drawers Studio opens on its own at phone widths. */
async function ensureStudioReady(targetPage) {
	await dismissLicenseModal(targetPage);
	await closeStudioDrawers(targetPage);
}

async function loginUi(targetPage = page) {
	await targetPage.goto(`${E2E_URL}/admin/login`);
	await targetPage.locator('input[type="email"]').fill(E2E_EMAIL);
	await targetPage.locator('input[type="password"]').fill(E2E_PASSWORD);
	await targetPage.getByRole('button', { name: /sign in/i }).click();
	await targetPage.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30000 });
	await dismissLicenseModal(targetPage);
}

async function clickPreviewButton(targetPage, previewButton) {
	try {
		await previewButton.click({ timeout: 2000 });
	} catch {
		await ensureStudioReady(targetPage);
		await previewButton.click({ timeout: 10000 });
	}
}

/** Waits until the PDF.js page is painted: one canvas, page counters and a text layer. */
async function waitForPreviewRendered(targetPage) {
	const dialog = targetPage.locator('dialog.preview-dialog[open]');
	await dialog.locator('.preview-sheet-frame canvas').first().waitFor({ state: 'visible', timeout: 20000 });
	await targetPage.waitForFunction(() => {
		const open = document.querySelector('dialog.preview-dialog[open]');
		const canvas = open?.querySelector('.preview-sheet-frame canvas');
		const count = Number.parseInt(open?.querySelector('.page-count')?.textContent ?? '', 10);
		const current = Number.parseInt(open?.querySelector('.page-number')?.textContent ?? '', 10);
		const text = open?.querySelector('.textLayer')?.textContent?.replace(/\s+/g, '') ?? '';

		return (
			Boolean(canvas) &&
			canvas.width > 0 &&
			canvas.height > 0 &&
			Number.isFinite(count) &&
			count > 0 &&
			Number.isFinite(current) &&
			current > 0 &&
			text !== ''
		);
	}, null, { timeout: 20000 });
	await waitForPreviewStable(targetPage);
}

/**
 * Waits for the viewer to stop re-rendering after an interaction or a viewport change.
 *
 * `previousSignature` guards controls whose effect is asynchronous (rotation asks the
 * engine for the turned page box first): the wait only settles once the rendered state
 * has actually moved away from the state captured before the click.
 */
async function waitForPreviewStable(targetPage, timeoutMs = 30000, previousSignature = null) {
	// Every call starts a fresh stability window: a tracker left over from an earlier
	// call could otherwise report "stable" before this interaction's re-layout starts.
	await targetPage.evaluate(() => {
		window.__previewStability = { signature: '', since: 0 };
	});
	await targetPage.waitForFunction((previous) => {
		const open = document.querySelector('dialog.preview-dialog[open]');
		const state = window.__previewStability ?? (window.__previewStability = { signature: '', since: 0 });

		if (!open) {
			state.signature = 'closed';
			state.since = performance.now();
			return false;
		}

		const canvas = open.querySelector('.preview-sheet-frame canvas');

		if (!canvas || canvas.width === 0 || canvas.height === 0) return false;

		const frame = open.querySelector('.preview-sheet-frame')?.getBoundingClientRect();
		const textLayer = open.querySelector('.textLayer')?.getBoundingClientRect();
		const signature = [
			canvas.width,
			canvas.height,
			Math.round((frame?.width ?? 0) * 100),
			Math.round((frame?.height ?? 0) * 100),
			Math.round(textLayer?.width ?? 0),
			Math.round(textLayer?.height ?? 0),
			open.querySelector('.zoom-level')?.textContent ?? '',
			open.querySelector('.page-number')?.textContent ?? '',
		].join('|');

		if (previous !== null && signature === previous) {
			state.signature = signature;
			state.since = performance.now();
			return false;
		}

		if (state.signature !== signature) {
			state.signature = signature;
			state.since = performance.now();
			return false;
		}

		return performance.now() - state.since >= 400;
	}, previousSignature, { timeout: timeoutMs, polling: 100 });
}

/** The rendered state a control change moves: canvas backing box, sheet box, text layer, zoom and page. */
async function previewSignature(targetPage) {
	return targetPage.evaluate(() => {
		const open = document.querySelector('dialog.preview-dialog[open]');
		const canvas = open?.querySelector('.preview-sheet-frame canvas');
		const frame = open?.querySelector('.preview-sheet-frame')?.getBoundingClientRect();
		const textLayer = open?.querySelector('.textLayer')?.getBoundingClientRect();

		return canvas && frame
			? [
					canvas.width,
					canvas.height,
					Math.round(frame.width * 100),
					Math.round(frame.height * 100),
					Math.round(textLayer?.width ?? 0),
					Math.round(textLayer?.height ?? 0),
					open.querySelector('.zoom-level')?.textContent ?? '',
					open.querySelector('.page-number')?.textContent ?? '',
				].join('|')
			: '';
	});
}

/** Resizes the viewport and waits for the re-laid-out page to finish repainting. */
async function resizePreviewTo(targetPage, size) {
	const previous = await previewSignature(targetPage);
	await targetPage.setViewportSize(size);
	await waitForPreviewStable(targetPage, 30000, previous);
}

/** Opens the record page and renders the collection's assigned template in the preview dialog (S1-S3). */
async function openRecordPreview(targetPage, template) {
	await setCollectionTemplate(api, 'pdf_audit_records', template.id);
	const tracked = trackAppRequests(targetPage);

	try {
		await targetPage.goto(`${E2E_URL}/admin/content/pdf_audit_records/1`);
		await ensureStudioReady(targetPage);
		const previewButton = targetPage.getByRole('button', { name: PREVIEW_BUTTON }).first();
		await previewButton.waitFor({ timeout: 20000 });
		assert.equal(await targetPage.locator('select[id$="-template-choice"]').count(), 0, 'S3: the item actions render no template picker before Preview');

		await clickPreviewButton(targetPage, previewButton);
		// The old flow stopped on a picker instead of opening the assigned document; fail on it directly.
		await targetPage.waitForFunction(
			() => Boolean(document.querySelector('dialog.preview-dialog[open]')) || Boolean(document.querySelector('select[id$="-template-choice"]')),
			null,
			{ timeout: 20000 },
		);
		assert.equal(await targetPage.locator('select[id$="-template-choice"]').count(), 0, 'S3: the item actions render no template picker after Preview');

		const dialog = targetPage.locator('dialog.preview-dialog[open]');
		await dialog.waitFor({ state: 'visible', timeout: 20000 });
		await waitForPreviewRendered(targetPage);
		tracked.assertNoTemplateQuery();
		tracked.assertNoMetadataWrites();
	} finally {
		tracked.stop();
	}
}

/** Opens the preview again in the same document, so the page's own instrumentation survives. */
async function reopenRecordPreview(targetPage) {
	const previewButton = targetPage.getByRole('button', { name: PREVIEW_BUTTON }).first();
	const tracked = trackAppRequests(targetPage);

	try {
		await ensureStudioReady(targetPage);
		await clickPreviewButton(targetPage, previewButton);
		await targetPage.locator('dialog.preview-dialog[open]').waitFor({ state: 'visible', timeout: 20000 });
		await waitForPreviewRendered(targetPage);
		assert.equal(await targetPage.locator('select[id$="-template-choice"]').count(), 0, 'S3: reopening renders no template picker');
		tracked.assertNoTemplateQuery();
		tracked.assertNoMetadataWrites();
	} finally {
		tracked.stop();
	}
}

/** Reads the real preview geometry: dialog, stage, sheet frame, canvas, text layer and controls. */
async function measurePreview(targetPage) {
	return targetPage.evaluate(() => {
		const dialog = document.querySelector('dialog.preview-dialog[open]');
		const rect = (element) => {
			if (!element) return null;
			const box = element.getBoundingClientRect();

			return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
		};
		const stage = dialog?.querySelector('.preview-stage') ?? null;
		const stageStyle = stage ? getComputedStyle(stage) : null;
		const frame = dialog?.querySelector('.preview-sheet-frame') ?? null;
		const canvases = [...(dialog?.querySelectorAll('.preview-sheet-frame canvas') ?? [])];
		const canvas = canvases[0] ?? null;
		const textLayer = dialog?.querySelector('.preview-sheet-frame .textLayer') ?? dialog?.querySelector('.textLayer') ?? null;

		return {
			viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
			devicePixelRatio: window.devicePixelRatio,
			dialog: rect(dialog),
			stage: rect(stage),
			frame: rect(frame),
			canvas: canvas
				? { ...rect(canvas), backingWidth: canvas.width, backingHeight: canvas.height }
				: null,
			canvasCount: canvases.length,
			canvasCountInDialog: dialog ? dialog.querySelectorAll('canvas').length : 0,
			iframeCount: dialog ? dialog.querySelectorAll('iframe').length : 0,
			textLayer: textLayer
				? {
					...rect(textLayer),
					text: textLayer.textContent ?? '',
					userSelect: getComputedStyle(textLayer).userSelect,
				}
				: null,
			zoomLabel: dialog?.querySelector('.zoom-level')?.textContent?.trim() ?? '',
			pageNumber: dialog?.querySelector('.page-number')?.textContent?.trim() ?? '',
			pageCount: dialog?.querySelector('.page-count')?.textContent?.trim() ?? '',
			stageScroll: stage
				? {
					clientWidth: stage.clientWidth,
					clientHeight: stage.clientHeight,
					scrollWidth: stage.scrollWidth,
					scrollHeight: stage.scrollHeight,
					scrollLeft: stage.scrollLeft,
					scrollTop: stage.scrollTop,
				}
				: null,
			stageBorder: stageStyle
				? {
					left: parseFloat(stageStyle.borderLeftWidth),
					right: parseFloat(stageStyle.borderRightWidth),
					top: parseFloat(stageStyle.borderTopWidth),
					bottom: parseFloat(stageStyle.borderBottomWidth),
				}
				: null,
			// Chromium paints overlay scrollbars (phones, emulated mobile) over the content instead
			// of reserving layout space, so the stage's padding box still equals its client box.
			stageScrollbars: stage && stageStyle
				? {
					overlayVertical:
						stage.scrollHeight > stage.clientHeight + 0.5 &&
						Math.abs(
							stage.getBoundingClientRect().width -
								parseFloat(stageStyle.borderLeftWidth) -
								parseFloat(stageStyle.borderRightWidth) -
								stage.clientWidth,
						) < 1,
					overlayHorizontal:
						stage.scrollWidth > stage.clientWidth + 0.5 &&
						Math.abs(
							stage.getBoundingClientRect().height -
								parseFloat(stageStyle.borderTopWidth) -
								parseFloat(stageStyle.borderBottomWidth) -
								stage.clientHeight,
						) < 1,
				}
				: null,
		};
	});
}

const EDGE_TOLERANCE_PX = 0.5;

/** One PDF.js page canvas, no legacy HTML frame, no second canvas anywhere in the dialog. */
function assertSingleCanvas(measurement, label) {
	assert.equal(measurement.iframeCount, 0, `${label}: the preview renders no HTML iframe`);
	assert.equal(measurement.canvasCount, 1, `${label}: exactly one page canvas is active inside the sheet frame`);
	assert.equal(measurement.canvasCountInDialog, 1, `${label}: the dialog holds no other canvas`);
}

/** The canvas CSS box and its sheet frame must agree on every edge, never only on a bound. */
function assertCanvasMatchesFrame(measurement, label) {
	const { frame, canvas } = measurement;
	assert.ok(frame, `${label}: the sheet frame is rendered`);
	assert.ok(canvas, `${label}: the page canvas is rendered`);
	const worst = Math.max(...['x', 'y', 'right', 'bottom'].map((edge) => Math.abs(canvas[edge] - frame[edge])));

	assert.ok(
		worst <= EDGE_TOLERANCE_PX,
		`${label}: the canvas fills the sheet frame on all four edges (max delta ${worst}; canvas ${JSON.stringify(canvas)} frame ${JSON.stringify(frame)})`,
	);
}

/** Selectable text layer: real text, overlaying the painted page, selection enabled. */
function assertTextLayer(measurement, label) {
	const { frame, textLayer } = measurement;

	assert.ok(textLayer, `${label}: the page renders a text layer`);
	assert.ok(textLayer.text.trim() !== '', `${label}: the text layer carries the page text`);
	assert.notEqual(textLayer.userSelect, 'none', `${label}: the text layer allows selection`);
	assert.ok(
		textLayer.x >= frame.x - 3 &&
			textLayer.y >= frame.y - 3 &&
			textLayer.right <= frame.right + 3 &&
			textLayer.bottom <= frame.bottom + 3,
		`${label}: the text layer sits over the painted page (text ${JSON.stringify(textLayer)} frame ${JSON.stringify(frame)})`,
	);
	assert.ok(
		textLayer.width >= frame.width - 4 && textLayer.height >= frame.height - 4,
		`${label}: the text layer covers the painted page (text ${textLayer.width}x${textLayer.height} frame ${frame.width}x${frame.height})`,
	);
}

/** The canvas backing store keeps device-pixel sharpness at the current CSS size. */
function assertBackingResolution(measurement, label) {
	const { canvas, devicePixelRatio } = measurement;

	assert.ok(canvas.width > 0, `${label}: the canvas has a CSS width`);
	assert.ok(
		canvas.backingWidth >= canvas.width * devicePixelRatio * 0.95,
		`${label}: the canvas backing store is rendered for DPR ${devicePixelRatio} (${canvas.backingWidth}px for ${canvas.width}px)`,
	);
}

function assertNoStageScrollbars(measurement, label) {
	const { stageScroll } = measurement;

	assert.ok(
		stageScroll.scrollWidth <= stageScroll.clientWidth && stageScroll.scrollHeight <= stageScroll.clientHeight,
		`${label}: no stage scrollbars at fit (${JSON.stringify(stageScroll)})`,
	);
}

/** The whole page fits the stage, centered, proportional, sharp and text-selectable. */
function assertPageFits(measurement, label, { ratio = A4_PORTRAIT_RATIO } = {}) {
	const { viewport, dialog, stage, stageScroll, stageBorder, frame } = measurement;

	assert.ok(dialog, `${label}: preview dialog is rendered`);
	assert.ok(
		dialog.x >= -0.5 && dialog.y >= -0.5 && dialog.right <= viewport.width + 0.5 && dialog.bottom <= viewport.height + 0.5,
		`${label}: dialog fits the viewport (${JSON.stringify(dialog)} in ${JSON.stringify(viewport)})`,
	);
	assertSingleCanvas(measurement, label);
	assertCanvasMatchesFrame(measurement, label);
	assertNoStageScrollbars(measurement, label);

	const clientLeft = stage.x + stageBorder.left;
	const clientTop = stage.y + stageBorder.top;
	const clientRight = clientLeft + stageScroll.clientWidth;
	const clientBottom = clientTop + stageScroll.clientHeight;

	assert.ok(
		frame.x >= clientLeft - 0.5 && frame.right <= clientRight + 0.5 && frame.y >= clientTop - 0.5 && frame.bottom <= clientBottom + 0.5,
		`${label}: page stays inside the stage (${JSON.stringify(frame)} inside ${clientLeft},${clientTop}-${clientRight},${clientBottom})`,
	);
	assert.ok(
		Math.abs((frame.x + frame.right) / 2 - (clientLeft + clientRight) / 2) <= 1 &&
			Math.abs((frame.y + frame.bottom) / 2 - (clientTop + clientBottom) / 2) <= 1,
		`${label}: page is centered in the stage`,
	);
	assert.ok(
		Math.abs(frame.width / frame.height - ratio) <= 0.03,
		`${label}: page keeps its print proportions (${frame.width}x${frame.height} vs ratio ${ratio})`,
	);
	assertTextLayer(measurement, label);
	assertBackingResolution(measurement, label);
}

function assertScreenText(measurement, marker, label) {
	// A theme may apply text-transform to the rendered heading, so the extracted text
	// carries the transformed case; compare case-folded (editable-themes contract change).
	const text = (measurement.textLayer?.text ?? '').replace(TEXT_MARKER_SPACE, '').toUpperCase();

	assert.ok(text.includes(marker.toUpperCase()), `${label}: the text layer carries "${marker}" (got "${text.slice(0, 120)}")`);
}

function assertScreenTextAbsent(measurement, marker, label) {
	const text = (measurement.textLayer?.text ?? '').replace(TEXT_MARKER_SPACE, '').toUpperCase();

	assert.ok(!text.includes(marker.toUpperCase()), `${label}: the text layer carries only the active page ("${marker}" is absent)`);
}

async function panToEnd(targetPage) {
	await targetPage.evaluate(() => {
		const stage = document.querySelector('dialog.preview-dialog[open] .preview-stage');
		stage.scrollLeft = stage.scrollWidth;
		stage.scrollTop = stage.scrollHeight;
	});
	await targetPage.waitForTimeout(250);
}

/** Decodes a viewport screenshot in a scratch page and averages the pixels at each CSS point. */
async function samplePixels(targetPage, points) {
	const screenshot = await targetPage.screenshot();
	const pageSize = await targetPage.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
	const analyzerContext = await browser.newContext({ viewport: { width: 400, height: 400 } });

	try {
		const analyzer = await analyzerContext.newPage();
		await analyzer.setContent('<canvas id="pixels"></canvas>');

		return await analyzer.evaluate(async ({ b64, pageSize: size, points: samples }) => {
			const image = new Image();
			image.src = `data:image/png;base64,${b64}`;
			await image.decode();
			const canvas = document.getElementById('pixels');
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext('2d');
			context.drawImage(image, 0, 0);
			const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
			const scaleX = canvas.width / size.width;
			const scaleY = canvas.height / size.height;

			return samples.map(({ x, y }) => {
				const px = Math.round(x * scaleX);
				const py = Math.round(y * scaleY);
				let r = 0;
				let g = 0;
				let b = 0;
				let n = 0;
				for (let dx = -1; dx <= 1; dx += 1) {
					for (let dy = -1; dy <= 1; dy += 1) {
						if (px + dx < 0 || py + dy < 0 || px + dx >= canvas.width || py + dy >= canvas.height) continue;
						const index = ((py + dy) * canvas.width + (px + dx)) * 4;
						r += data[index];
						g += data[index + 1];
						b += data[index + 2];
						n += 1;
					}
				}
				return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
			});
		}, { b64: screenshot.toString('base64'), pageSize, points });
	} finally {
		await analyzerContext.close().catch(() => {});
	}
}

/** Downsamples a clip of the painted stage into per-block brightness, to compare two pages. */
async function sampleBlocks(targetPage, region, columns, rows) {
	const clip = {
		x: Math.round(region.x),
		y: Math.round(region.y),
		width: Math.max(1, Math.floor(region.width)),
		height: Math.max(1, Math.floor(region.height)),
	};
	const screenshot = await targetPage.screenshot({ clip });
	const analyzerContext = await browser.newContext({ viewport: { width: 400, height: 400 } });

	try {
		const analyzer = await analyzerContext.newPage();
		await analyzer.setContent('<canvas id="blocks"></canvas>');

		return await analyzer.evaluate(async ({ b64, columns: cols, rows: rowCount }) => {
			const image = new Image();
			image.src = `data:image/png;base64,${b64}`;
			await image.decode();
			const canvas = document.getElementById('blocks');
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext('2d');
			context.drawImage(image, 0, 0);
			const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
			const blocks = [];
			for (let row = 0; row < rowCount; row += 1) {
				for (let column = 0; column < cols; column += 1) {
					const x0 = Math.floor((column * canvas.width) / cols);
					const x1 = Math.max(x0 + 1, Math.floor(((column + 1) * canvas.width) / cols));
					const y0 = Math.floor((row * canvas.height) / rowCount);
					const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * canvas.height) / rowCount));
					let total = 0;
					let count = 0;
					for (let y = y0; y < y1; y += 1) {
						for (let x = x0; x < x1; x += 1) {
							const index = (y * canvas.width + x) * 4;
							total += (data[index] + data[index + 1] + data[index + 2]) / 3;
							count += 1;
						}
					}
					blocks.push(Math.round(total / count));
				}
			}
			return blocks;
		}, { b64: screenshot.toString('base64'), columns, rows });
	} finally {
		await analyzerContext.close().catch(() => {});
	}
}

/** The part of the sheet that is actually on screen inside the stage. */
function visibleRegion(measurement) {
	const { stage, stageScroll, stageBorder, frame } = measurement;
	const clientLeft = stage.x + stageBorder.left;
	const clientTop = stage.y + stageBorder.top;
	const clientRight = clientLeft + stageScroll.clientWidth;
	const clientBottom = clientTop + stageScroll.clientHeight;
	const left = Math.max(clientLeft, frame.x);
	const top = Math.max(clientTop, frame.y);
	const right = Math.min(clientRight, frame.right);
	const bottom = Math.min(clientBottom, frame.bottom);

	return { x: left, y: top, width: right - left, height: bottom - top };
}

/** How far inside the visible sheet the edge samples sit, and the overlay-scrollbar footprint. */
const PAPER_EDGE_INSET_PX = 4;
const OVERLAY_SCROLLBAR_INSET_PX = 16;

/**
 * Painted-pixel regression (S3, S55): the white page covers every visible edge of the
 * sheet, and the stage gutter keeps its gray. Geometry alone misses a clipped or
 * wrongly sized paint.
 *
 * On phones Chromium draws overlay scrollbars on top of the content, so an edge sample
 * moves inward past the scrollbar thumb when the stage's scrollbars are overlays; a
 * classic scrollbar reserves layout space and does not cover the sheet.
 */
async function assertPagePaint(targetPage, measurement, label) {
	const { frame } = measurement;
	const region = visibleRegion(measurement);
	const left = region.x;
	const top = region.y;
	const right = region.x + region.width;
	const bottom = region.y + region.height;
	const midX = (left + right) / 2;
	const midY = (top + bottom) / 2;
	const { stage, stageScroll, stageBorder } = measurement;
	const clientLeft = stage.x + stageBorder.left;
	const clientTop = stage.y + stageBorder.top;
	const clientRight = clientLeft + stageScroll.clientWidth;
	const clientBottom = clientTop + stageScroll.clientHeight;
	const insetX = measurement.stageScrollbars?.overlayVertical ? OVERLAY_SCROLLBAR_INSET_PX : PAPER_EDGE_INSET_PX;
	const insetY = measurement.stageScrollbars?.overlayHorizontal ? OVERLAY_SCROLLBAR_INSET_PX : PAPER_EDGE_INSET_PX;
	const rightEdgeName = insetX > PAPER_EDGE_INSET_PX
		? `the visible sheet right edge (inset ${insetX}px past the overlay scrollbar)`
		: 'the visible sheet right edge';
	const bottomEdgeName = insetY > PAPER_EDGE_INSET_PX
		? `the visible sheet bottom edge (inset ${insetY}px past the overlay scrollbar)`
		: 'the visible sheet bottom edge';

	const paper = [
		['the visible sheet centre', midX, midY],
		['the visible sheet left edge', left + PAPER_EDGE_INSET_PX, midY],
		[rightEdgeName, right - insetX, midY],
		[bottomEdgeName, midX, bottom - insetY],
		['the visible sheet bottom-right corner', right - insetX, bottom - insetY],
	];
	const gutter = [];

	if (frame.y - clientTop > 12) gutter.push(['above the sheet', clientLeft + 8, frame.y - 5]);
	if (clientBottom - frame.bottom > 12) gutter.push(['below the sheet', clientLeft + 8, clientBottom - 5]);
	if (frame.x - clientLeft > 12) gutter.push(['left of the sheet', clientLeft + 5, midY]);
	if (clientRight - frame.right > 12) gutter.push(['right of the sheet', clientRight - 5, midY]);

	const colors = await samplePixels(targetPage, [...paper, ...gutter].map(([, x, y]) => ({ x, y })));

	paper.forEach(([name], index) => {
		const color = colors[index];

		assert.ok(color.every((value) => value >= 235), `${label}: ${name} is painted white paper (rgb ${color})`);
	});
	gutter.forEach(([name], offset) => {
		const color = colors[paper.length + offset];

		assert.ok(
			color.every((value, channel) => Math.abs(value - STAGE_GRAY[channel]) <= 30),
			`${label}: the stage ${name} is gray (rgb ${color})`,
		);
	});
}

async function selectTextLayer(targetPage) {
	return targetPage.evaluate(() => {
		const layer = document.querySelector('dialog.preview-dialog[open] .textLayer');

		if (!layer) return '';

		const range = document.createRange();
		range.selectNodeContents(layer);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);

		return selection?.toString() ?? '';
	});
}

/**
 * The compact preview sidebar: collapsed by default on phones, always inline on
 * wider viewports. These helpers open it only when the control being clicked is
 * not already visible, so the same steps run on every viewport (S52).
 */
const PREVIEW_SIDEBAR = 'dialog.preview-dialog[open] .preview-sidebar';
const PREVIEW_SIDEBAR_TOGGLE = 'dialog.preview-dialog[open] .sidebar-toggle button';

async function openPreviewSidebar(targetPage) {
	const sidebar = targetPage.locator(PREVIEW_SIDEBAR);
	if (await sidebar.isVisible()) return;

	await targetPage.locator(PREVIEW_SIDEBAR_TOGGLE).click({ timeout: 10000 });
	await sidebar.waitFor({ state: 'visible', timeout: 10000 });
}

/**
 * Dismisses the compact drawer through Escape. The drawer stays open across its actions
 * (S54), so the viewer tests that need an unobstructed page close it themselves.
 */
async function closePreviewSidebar(targetPage) {
	const sidebar = targetPage.locator(PREVIEW_SIDEBAR);
	if (!(await sidebar.isVisible())) return;

	await targetPage.keyboard.press('Escape');
	await sidebar.waitFor({ state: 'hidden', timeout: 10000 });
}

async function clickPreviewControl(targetPage, name) {
	const button = targetPage.locator('dialog.preview-dialog[open]').getByRole('button', { name }).first();
	const openedDrawer = !(await button.isVisible());

	if (openedDrawer) await openPreviewSidebar(targetPage);
	await button.click({ timeout: 10000 });
	if (openedDrawer) await closePreviewSidebar(targetPage);
}

async function clickPreviewSelector(targetPage, selector) {
	const control = targetPage.locator(`dialog.preview-dialog[open] ${selector}`).first();
	const openedDrawer = !(await control.isVisible());

	if (openedDrawer) await openPreviewSidebar(targetPage);
	await control.click({ timeout: 10000 });
	if (openedDrawer) await closePreviewSidebar(targetPage);
}

/** Rotates through the toolbar and waits for the turned page to be laid out and painted. */
async function rotatePageAndSettle(targetPage) {
	const previous = await previewSignature(targetPage);
	await clickPreviewSelector(targetPage, '.rotate-page button');
	await waitForPreviewStable(targetPage, 30000, previous);
}

/** Records every document response so a test can compare it with what the dialog downloads. */
function trackDocumentResponses(targetPage) {
	const urls = [];
	const bodies = [];

	targetPage.on('request', (request) => {
		if (request.url().includes('/pdf-studio/document/')) urls.push(request.url());
	});
	targetPage.on('response', (response) => {
		if (!response.url().includes('/pdf-studio/document/')) return;
		bodies.push(response.body().then((buffer) => Buffer.from(buffer)).catch(() => Buffer.alloc(0)));
	});

	return {
		urls,
		bodies,
		ready: async () => {
			const deadline = Date.now() + 20000;

			while (bodies.length === 0) {
				if (Date.now() > deadline) throw new Error('The preview never requested /pdf-studio/document/.');
				await new Promise((resolve) => setTimeout(resolve, 50));
			}

			return bodies.at(-1);
		},
	};
}

/**
 * Instrumentation: records the bytes behind every object URL the page creates.
 *
 * The preview's new-tab link is a `blob:` URL, and Studio's Content Security Policy
 * (`connect-src 'self' https: wss:`) refuses to `fetch()` it from the page. Reading the
 * `Blob` the page handed to `URL.createObjectURL` proves the same bytes without
 * relaxing that policy.
 */
function trackObjectUrls() {
	const nativeCreate = URL.createObjectURL.bind(URL);
	const created = new Map();
	window.__previewObjectUrls = created;
	URL.createObjectURL = (blob) => {
		const url = nativeCreate(blob);

		if (blob instanceof Blob) {
			created.set(
				url,
				blob
					.arrayBuffer()
					.then((buffer) => {
						const bytes = new Uint8Array(buffer);
						let binary = '';
						const chunk = 0x8000;

						for (let offset = 0; offset < bytes.length; offset += chunk) {
							binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
						}

						return btoa(binary);
					})
					.catch(() => null),
			);
		}

		return url;
	};
	window.__previewObjectUrlBytes = async (url) => {
		const pending = created.get(url);

		return pending ? pending : null;
	};
}

/** Instrumentation: counts PDF.js workers created and terminated by the page. */
function trackWorkers() {
	const NativeWorker = window.Worker;

	if (typeof NativeWorker !== 'function') return;

	const registry = { created: 0, terminated: 0, live: 0, urls: [] };
	window.__previewWorkers = registry;

	window.Worker = class TrackedWorker extends NativeWorker {
		constructor(url, options) {
			super(url, options);
			registry.created += 1;
			registry.live += 1;
			registry.urls.push(String(url).slice(0, 300));
			const nativeTerminate = NativeWorker.prototype.terminate;
			let stopped = false;

			this.terminate = () => {
				if (!stopped) {
					stopped = true;
					registry.terminated += 1;
					registry.live -= 1;
				}

				return nativeTerminate.call(this);
			};
		}
	};
}

/** Creates a browser context, logs in and runs `body` with its page; fails on CSP violations. */
async function withPreviewSession(contextOptions, body) {
	const previewContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...contextOptions });
	await previewContext.addInitScript(trackObjectUrls);
	await previewContext.addInitScript(trackWorkers);
	const previewPage = await previewContext.newPage();
	const violations = [];
	previewPage.on('console', (message) => {
		if (message.type() === 'error' && CSP_VIOLATION.test(message.text())) violations.push(message.text());
	});
	previewPage.on('pageerror', (error) => {
		if (CSP_VIOLATION.test(String(error))) violations.push(String(error));
	});

	try {
		await loginUi(previewPage);
		await body(previewPage);
		assert.deepEqual(violations, [], 'the preview loads with no Content Security Policy or worker violation');
	} finally {
		await previewContext.close().catch(() => {});
	}
}

async function openTemplateCollection() {
	await page.goto(`${E2E_URL}/admin/content/pdf_templates`);
	await dismissLicenseModal();
	await page.locator('tr', { hasText: e2eTemplates.markers.a }).first().waitFor({ timeout: 30000 });
	await dismissLicenseModal();
}

async function rowFor(name) {
	return page.locator('tr', { hasText: name }).first();
}

async function selectRows(markers) {
	for (const marker of markers) {
		const row = await rowFor(marker);
		const checkbox = row.locator('button[role="checkbox"]').first();
		if ((await checkbox.getAttribute('aria-pressed')) !== 'true') {
			await checkbox.click();
			await checkbox.waitFor({ state: 'visible' });
			await page.waitForFunction(
				(element) => element.getAttribute('aria-pressed') === 'true',
				await checkbox.elementHandle(),
			);
		}
	}
}

async function openSidebar() {
	const summary = page.locator('.pdf-collection-sidebar > summary');
	await summary.waitFor({ timeout: 15000 });
	const details = page.locator('.pdf-collection-sidebar');
	if (!(await details.getAttribute('open'))) await summary.click();
	await page.locator('.pdf-collection-sidebar > .pdf-section-body').waitFor({ timeout: 15000 });
	await page.locator('.pdf-collection-sidebar > .pdf-section-body[aria-busy="false"]').waitFor({ timeout: 15000 });
}

async function downloadWith(buttonName) {
	const requestPromise = page.waitForRequest((request) => request.url().includes('/pdf-studio/document/'));
	const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
	await page.getByRole('button', { name: buttonName, exact: true }).click();
	const request = await requestPromise;
	const download = await downloadPromise;
	const filePath = await download.path();
	const bytes = await readFile(filePath);

	return { request, download, bytes, filename: download.suggestedFilename() };
}

/** Records the app's endpoint calls and metadata writes so tests assert on real requests (S1-S3). */
function trackAppRequests(targetPage) {
	const endpoints = [];
	const metadataWrites = [];
	const listener = (request) => {
		const url = request.url();

		if (url.includes('/pdf-studio/preview/') || url.includes('/pdf-studio/document/')) {
			endpoints.push({ method: request.method(), url });
		}
		if (request.method() !== 'GET' && (url.includes('/fields/') || url.includes('/collections/'))) {
			metadataWrites.push(`${request.method()} ${url}`);
		}
	};

	targetPage.on('request', listener);

	return {
		endpoints,
		metadataWrites,
		assertNoTemplateQuery() {
			assert.ok(endpoints.length > 0, 'the app requested the PDF Studio endpoint');
			for (const { url } of endpoints) {
				assert.equal(new URL(url).searchParams.has('template'), false, `S2/S3: the app sends no template query (${url})`);
			}
		},
		assertNoMetadataWrites() {
			assert.deepEqual(metadataWrites, [], 'S1/S3: the app performs no collection or field metadata writes');
		},
		stop() {
			targetPage.off('request', listener);
		},
	};
}

/** One direct endpoint probe carrying the fixture's administrator token and Spanish locale. */
async function endpointGet(path) {
	const response = await fetch(`${E2E_URL}${path}`, {
		headers: { Authorization: `Bearer ${token}`, 'Directus-Locale': 'es-MX' },
	});
	const text = await response.text();
	let body = null;

	try { body = JSON.parse(text); } catch { body = null; }

	return { status: response.status, contentType: response.headers.get('content-type') ?? '', text, body };
}

/** One direct request as any fixture principal; never parses a PDF/ZIP body as text only. */
async function requestAs(principalToken, path, { method = 'GET', body } = {}) {
	const response = await fetch(`${E2E_URL}${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${principalToken}`,
			'Directus-Locale': 'es-MX',
			...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const contentType = response.headers.get('content-type') ?? '';
	const bytes = Buffer.from(await response.arrayBuffer());
	const text = bytes.toString('utf8');
	let json = null;

	if (contentType.includes('application/json')) {
		try { json = JSON.parse(text); } catch { json = null; }
	}

	return { status: response.status, contentType, headers: response.headers, bytes, text, json };
}

before(async () => {
	assertE2EConfig();

	token = await loginApi();
	api = createApi(token);
	originalCollectionTemplates = {
		pdf_audit_records: await getCollectionTemplate(api, 'pdf_audit_records'),
		pdf_templates: await getCollectionTemplate(api, 'pdf_templates'),
		pdf_themes: await getCollectionTemplate(api, 'pdf_themes'),
	};
	collectionTemplatesCaptured = true;
	// S2: PDF Studio is off by default, so every existing case that exercises the
	// enabled UI explicitly enables its fixture collection; `after` restores the originals.
	originalCollectionEnabled = {
		pdf_audit_records: await getCollectionEnabled(api, 'pdf_audit_records'),
		pdf_templates: await getCollectionEnabled(api, 'pdf_templates'),
		pdf_themes: await getCollectionEnabled(api, 'pdf_themes'),
	};
	collectionEnabledCaptured = true;
	// Enable the fixture collections only when the toggle field exists, so the existing
	// cases stay runnable against a build without it; the new cases fail on its absence.
	const enabledField = await api.get('/fields/directus_collections/pdf_studio_enabled').then((response) => response?.data ?? null).catch(() => null);
	if (enabledField) {
		await setCollectionEnabled(api, 'pdf_audit_records', true);
		await setCollectionEnabled(api, 'pdf_templates', true);
	}
	await ensureSettings(api);
	const me = await getMe(api);
	originalLanguage = me.language ?? 'en-US';
	await setLanguage(api, 'es-MX');

	tag = uniqueTag();
	const compactTag = tag.replace(/[^a-z0-9]/gi, '');
	themeId = await firstThemeId(api);
	const base = { theme: themeId };
	const templateA = await createTemplate(api, { ...base, name: `E2E Support A ${tag}`, html: `<p>{{ $name }}</p><p>E2E-A-${tag}</p>` });
	const templateB = await createTemplate(api, { ...base, name: `E2E Support B ${tag}`, html: `<p>{{ $name }}</p><p>E2E-B-${tag}</p>` });
	const broken = await createTemplate(api, { ...base, name: `E2E Broken ${tag}`, html: `{{/if}} E2E-Broken-${tag}` });
	const field = await api.get('/fields/pdf_audit_records/pdf_actions');
	originalFieldOptions = field?.data?.meta?.options ?? null;
	fieldOptionsCaptured = true;
	const previewBase = { theme: themeId };
	const previewShort = await createTemplate(api, {
		...previewBase,
		name: `Preview Short ${tag}`,
		html: `<p>{{ $title }}</p><p>PreviewShort${compactTag}</p>`,
	});
	// Three explicit printed pages: CSS page breaks are honoured by the converter, so the
	// template yields a real three-page PDF whose pages differ in text volume.
	const previewPages = await createTemplate(api, {
		...previewBase,
		name: `Preview Pages ${tag}`,
		html: [
			`<section><h1>PagesOne${compactTag}</h1></section>`,
			`<section><h1>PagesTwo${compactTag}</h1>${Array.from({ length: 12 }, (_, index) => `<p>Second page line ${index + 1}</p>`).join('')}</section>`,
			`<section><h1>PagesThree${compactTag}</h1>${Array.from({ length: 20 }, (_, index) => `<p>Third page line ${index + 1}</p>`).join('')}</section>`,
		].join(''),
		css: 'section { break-after: page; }',
	});
	previewTemplates = {
		short: { id: previewShort, name: `Preview Short ${tag}`, marker: `PreviewShort${compactTag}` },
		pages: {
			id: previewPages,
			name: `Preview Pages ${tag}`,
			markers: [`PagesOne${compactTag}`, `PagesTwo${compactTag}`, `PagesThree${compactTag}`],
		},
	};
	// A second readable template proves unassigned collections stay refused (S2).
	const singleTemplateId = await createTemplate(api, {
		theme: themeId,
		name: `Single Theme ${tag}`,
		html: `<p>SingleTheme${compactTag}</p>`,
	});
	singleTemplate = { id: singleTemplateId, name: `Single Theme ${tag}`, marker: `SingleTheme${compactTag}` };
	e2eTemplates = {
		a: templateA,
		b: templateB,
		broken,
		markers: {
			a: `E2E-A-${tag}`,
			b: `E2E-B-${tag}`,
			broken: `E2E-Broken-${tag}`,
		},
		selected: [`E2E-A-${tag}`, `E2E-B-${tag}`],
	};
	baseline = await countFilesAndFolders(api);
	downloads = await mkdtemp(join(tmpdir(), 'pdf-studio-e2e-'));

	// Classic scrollbars: Playwright's headless default hides them, which masks every layout
	// bug where a scrollbar steals width from the preview sheet or the stage. Site isolation
	// matches real Chromium/Brave: without it headless keeps sandboxed frames in-process and
	// hides their device-ratio viewport bug.
	browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--site-per-process'] });
	context = await browser.newContext({ acceptDownloads: true });
	// S1: the native field menu copies and pastes through the browser clipboard.
	await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: E2E_URL });
	page = await context.newPage();
	await loginUi();
});

after(async () => {
	try {
		if (page) await page.close().catch(() => {});
		if (context) await context.close().catch(() => {});
		if (browser) await browser.close().catch(() => {});
	} finally {
		if (api) {
			// Restore the collection assignments before deleting fixture templates (S1).
			if (collectionTemplatesCaptured) {
				await setCollectionTemplate(api, 'pdf_audit_records', originalCollectionTemplates.pdf_audit_records);
				await setCollectionTemplate(api, 'pdf_templates', originalCollectionTemplates.pdf_templates);
				await setCollectionTemplate(api, 'pdf_themes', originalCollectionTemplates.pdf_themes);
			}
			if (collectionEnabledCaptured) {
				for (const [collection, original] of Object.entries(originalCollectionEnabled)) {
					const desired = original === true;
					const current = (await getCollectionEnabled(api, collection)) === true;
					if (current !== desired) await setCollectionEnabled(api, collection, desired);
				}
			}
			if (e2eTemplates) {
				await deleteTemplate(api, e2eTemplates.a);
				await deleteTemplate(api, e2eTemplates.b);
				await deleteTemplate(api, e2eTemplates.broken);
			}
			if (previewTemplates) {
				await deleteTemplate(api, previewTemplates.short.id);
				await deleteTemplate(api, previewTemplates.pages.id);
			}
			if (singleTemplate) await deleteTemplate(api, singleTemplate.id);
			if (originalLanguage) await setLanguage(api, originalLanguage).catch(() => {});
		}
		if (downloads) await rm(downloads, { recursive: true, force: true }).catch(() => {});
		// Restore the field options snapshot (including a null original) and let a failure surface.
		if (api && fieldOptionsCaptured) {
			await api.patch('/fields/pdf_audit_records/pdf_actions', { meta: { options: originalFieldOptions } });
		}
	}
});

test('S25: collection sidebar applies the collection assignment and downloads merged PDF + ZIP in Spanish', async () => {
	await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.a);
	const tracked = trackAppRequests(page);

	try {
		await openTemplateCollection();
		await selectRows(e2eTemplates.selected);
		await openSidebar();

		assert.equal(await page.locator('.pdf-collection-sidebar select').count(), 0, 'S3: the collection sidebar renders no template picker');
		await page.getByText('2 seleccionados · 1 PDF combinado o 2 en ZIP', { exact: true }).waitFor();
		await page.getByText('Combinar: 1 PDF combinado.', { exact: true }).waitFor();
		await page.getByText('ZIP con 2 documentos.', { exact: true }).waitFor();

		const merged = await downloadWith('Combinar y descargar PDF');
		assert.equal(new URL(merged.request.url()).searchParams.has('template'), false, 'S2: merged download uses the collection assignment, not a template query');
		assert.match(merged.request.url(), /output=merged(?:&|$)/);
		assert.match(merged.filename, /2-documents\.pdf$/);
		assert.equal(merged.bytes.subarray(0, 5).toString('latin1'), '%PDF-');

		const zip = await downloadWith('Descargar ZIP');
		assert.equal(new URL(zip.request.url()).searchParams.has('template'), false, 'S2: ZIP download uses the collection assignment, not a template query');
		assert.match(zip.request.url(), /output=zip(?:&|$)/);
		assert.match(zip.filename, /2-documents\.zip$/);
		assert.equal(zip.bytes.subarray(0, 2).toString('latin1'), 'PK');
		const zipText = zip.bytes.toString('latin1');
		assert.match(zipText, /0001\.pdf/);
		assert.match(zipText, /0002\.pdf/);

		tracked.assertNoTemplateQuery();
		tracked.assertNoMetadataWrites();
	} finally {
		tracked.stop();
	}
});

test('S22: a broken assigned template shows the endpoint Spanish diagnostic in the sidebar', async () => {
	await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.broken);
	const tracked = trackAppRequests(page);

	try {
		await openTemplateCollection();
		await selectRows(e2eTemplates.selected);
		await openSidebar();
		assert.equal(await page.locator('.pdf-collection-sidebar select').count(), 0, 'S3: the collection sidebar renders no template picker');
		await page.getByRole('button', { name: 'Combinar y descargar PDF', exact: true }).click();
		const alert = page.locator('.pdf-collection-sidebar [role="alert"]').last();
		await alert.waitFor({ timeout: 30000 });
		const text = await alert.innerText();
		assert.match(text, new RegExp(escapeRegExp(String(e2eTemplates.broken))));
		assert.match(text, /no se puede renderizar/i);
		tracked.assertNoTemplateQuery();
		tracked.assertNoMetadataWrites();
	} finally {
		tracked.stop();
	}
});

test('S21/S25: sidebar switches between Spanish and English localized copy', async () => {
	await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.a);
	await setLanguage(api, 'en-US');
	await openTemplateCollection();
	await selectRows(e2eTemplates.selected);
	await openSidebar();
	assert.equal(await page.locator('.pdf-collection-sidebar select').count(), 0, 'S3: the collection sidebar renders no template picker');
	await page.getByText('2 selected · 1 merged PDF or 2 in a ZIP', { exact: true }).waitFor();
	await page.getByRole('button', { name: 'Merge and download PDF', exact: true }).waitFor();
	await page.getByRole('button', { name: 'Download ZIP', exact: true }).waitFor();
	await setLanguage(api, 'es-MX');
});

test('S2: the PDF settings panel edits color, optimize and passes with dirty Save gating and API restore', async () => {
	const readSettings = async () => {
		const response = await api.get('/items/pdf_settings');
		const row = Array.isArray(response?.data) ? response.data[0] : response?.data;

		return {
			color_mode: row?.color_mode ?? null,
			optimize: row?.optimize ?? null,
			optimize_passes: row?.optimize_passes ?? null,
		};
	};
	const originalSettings = await readSettings();
	const originalTemplate = await getCollectionTemplate(api, 'pdf_templates');
	const baselineSettings = {
		color_mode: 'color',
		optimize: true,
		optimize_passes: ['object_streams', 'dedup', 'recompress_images', 'compress_streams', 'subset_fonts'],
	};

	try {
		await api.patch('/items/pdf_settings', baselineSettings);
		await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.a);
		await setLanguage(api, 'es-MX');
		await openTemplateCollection();
		await openSidebar();

		const advanced = page.locator('.pdf-collection-sidebar .pdf-advanced');
		if (!(await advanced.getAttribute('open'))) await page.locator('.pdf-advanced > summary').click();
		await advanced.locator('.pdf-section-body[aria-busy="false"]').waitFor({ timeout: 15000 });

		const colorOptions = advanced.locator('.pdf-color-options');
		await colorOptions.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(await colorOptions.getByRole('button').count(), 2, 'S2: the color control offers exactly two options');
		const colorOption = advanced.getByRole('button', { name: 'Color', exact: true });
		const grayOption = advanced.getByRole('button', { name: 'Grises', exact: true });
		assert.equal(await colorOption.getAttribute('aria-pressed') === 'true', true, 'S2: the loaded color mode is selected');

		const optimizeSwitch = advanced.getByRole('checkbox', { name: 'Optimizar el PDF', exact: true });
		assert.equal(await optimizeSwitch.getAttribute('aria-checked'), 'true', 'S2: optimize renders as an accessible checked checkbox');
		assert.equal(await optimizeSwitch.getAttribute('aria-pressed'), 'true', 'S2: the checkbox reflects the loaded optimize value');

		const passes = advanced.locator('.pdf-advanced-passes');
		assert.equal(await passes.count(), 1, 'S2: the passes live in their own collapsible group');
		assert.equal(await passes.evaluate((element) => element.open), false, 'S2: the passes group starts collapsed');
		const passesSummary = advanced.locator('.pdf-advanced-passes > summary');
		assert.match(
			(await passesSummary.innerText()).replace(/\s+/g, ' ').trim(),
			/5 de 5/,
			'S2: the collapsed summary shows the localized active count',
		);

		const saveButton = advanced.getByRole('button', { name: 'Guardar', exact: true });
		assert.equal(await saveButton.isDisabled(), true, 'S2: Save starts disabled while the form is pristine');

		await grayOption.click({ timeout: 10000 });
		assert.equal(await grayOption.getAttribute('aria-pressed') === 'true', true, 'S2: selecting the second color option updates the selector');
		assert.equal(await saveButton.isDisabled(), false, 'S2: changing color enables Save');

		await passesSummary.click({ timeout: 10000 });
		await passes.locator('.pdf-passes-body').waitFor({ state: 'visible', timeout: 10000 });
		const subsetFonts = passes.getByRole('checkbox', { name: 'Incluir solo los caracteres usados', exact: true });
		await subsetFonts.click({ timeout: 10000 });
		assert.match(
			(await passesSummary.innerText()).replace(/\s+/g, ' ').trim(),
			/4 de 5/,
			'S2: the live summary follows the individual pass toggles',
		);

		const savedResponse = page.waitForResponse(
			(response) => response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/items/pdf_settings',
			{ timeout: 15000 },
		);
		await saveButton.click({ timeout: 10000 });
		assert.equal((await savedResponse).status(), 200, 'S2: Save writes the settings singleton');
		await advanced.locator('.pdf-save-state').getByText('Guardado', { exact: true }).waitFor({ timeout: 10000 });
		assert.equal(await saveButton.isDisabled(), true, 'S2: Save disables again relative to the successful write');

		const saved = await readSettings();
		assert.equal(saved.color_mode, 'gray', 'S2: the saved row carries the selected color mode');
		assert.equal(saved.optimize, true, 'S2: the saved row keeps optimize enabled');
		assert.deepEqual(
			saved.optimize_passes,
			baselineSettings.optimize_passes.filter((pass) => pass !== 'subset_fonts'),
			'S2: the saved row carries the edited pass toggle',
		);

		await optimizeSwitch.click({ timeout: 10000 });
		assert.equal(await optimizeSwitch.getAttribute('aria-checked'), 'false', 'S2: the switch reports the off state');
		await advanced.locator('.pdf-advanced-passes').waitFor({ state: 'detached', timeout: 10000 });
		await optimizeSwitch.click({ timeout: 10000 });
		assert.equal(await optimizeSwitch.getAttribute('aria-checked'), 'true', 'S2: the switch reports the on state');
		const restoredPasses = advanced.locator('.pdf-advanced-passes');
		await restoredPasses.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(await restoredPasses.evaluate((element) => element.open), false, 'S2: the passes group collapses again after re-enabling optimize');
		assert.match(
			(await advanced.locator('.pdf-advanced-passes > summary').innerText()).replace(/\s+/g, ' ').trim(),
			/4 de 5/,
			'S2: the pass summary survives the optimize toggle',
		);
		assert.equal(await saveButton.isDisabled(), true, 'S2: returning to the saved values disables Save again');
	} finally {
		await api.patch('/items/pdf_settings', originalSettings);
		await setCollectionTemplate(api, 'pdf_templates', originalTemplate);
	}
});

test('S25: interactive downloads never mutate Directus Files or Folders', async () => {
	const afterCounts = await countFilesAndFolders(api);
	assert.deepEqual(afterCounts, baseline, 'directus_files/directus_folders counts stay unchanged');
});

test('S1: the native Plantilla PDF v-select saves a readable template by name with Guardar and survives reload', async () => {
	await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
	await page.goto(`${E2E_URL}/admin/settings/data-model/pdf_audit_records`);
	await ensureStudioReady(page);

	const field = page.locator('[data-field="pdf_studio_template"]');
	await field.waitFor({ state: 'visible', timeout: 20000 });
	await field.locator('.interface').first().waitFor({ state: 'visible', timeout: 20000 });

	// S1/S2: the localized presentation divider, the enabled toggle and the template
	// selector render in that order, with the divider above both fields.
	const divider = page.locator('[data-field="pdf_studio_divider"]');
	const enabledField = page.locator('[data-field="pdf_studio_enabled"]');
	await divider.waitFor({ state: 'visible', timeout: 20000 });
	await enabledField.waitFor({ state: 'visible', timeout: 20000 });
	const order = await page.evaluate(() => {
		const names = ['pdf_studio_divider', 'pdf_studio_enabled', 'pdf_studio_template'];
		const fields = [...document.querySelectorAll('[data-field]')];

		return names.map((name) => fields.findIndex((node) => node.getAttribute('data-field') === name));
	});
	assert.ok(order.every((index) => index >= 0), `S1/S2: divider, enabled and template fields are rendered (${JSON.stringify(order)})`);
	assert.ok(order[0] < order[1] && order[1] < order[2], `S1/S2: field order is divider, enabled, template (${JSON.stringify(order)})`);
	const dividerText = (await divider.innerText()).replace(/\s+/g, ' ').trim();
	assert.ok(dividerText.length > 0, 'S1: the divider is a presentation divider with a title');
	assert.doesNotMatch(dividerText, /\$t:|pdf_studio\./, `S1: the divider title is localized, not a raw translation key (${dividerText})`);
	assert.ok((await divider.locator('[data-icon="picture_as_pdf"]').count()) >= 1, 'S1: the divider carries the picture_as_pdf icon');
	const dividerBox = await divider.boundingBox();
	const enabledBox = await enabledField.boundingBox();
	const templateBox = await field.boundingBox();
	assert.ok(
		dividerBox && enabledBox && templateBox && dividerBox.y + dividerBox.height <= enabledBox.y && enabledBox.y < templateBox.y,
		'S1/S2: the divider sits above both fields and the toggle above the template selector',
	);
	// S1: the template field renders the native Directus label (the interface no longer
	// hides it and no longer draws its own heading).
	const label = page.getByText('Plantilla PDF', { exact: true }).filter({ visible: true }).first();
	await label.waitFor({ state: 'visible', timeout: 10000 });
	assert.equal(await page.locator('.collection-template h2').count(), 0, 'S1: the interface renders no heading of its own');

	assert.equal(await field.locator('input[type="number"]').count(), 0, 'S1: the assignment is no longer a numeric input');
	assert.equal(await field.locator('.v-select').count(), 1, 'S1: the assignment uses the native Directus v-select');

	await page.waitForFunction(
		(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
		previewTemplates.short.name,
		{ timeout: 10000 },
	);
	await field.locator('.v-select .input').first().click();
	const popper = page.locator('.v-menu-popper.active .v-menu-content').last();
	await popper.waitFor({ state: 'visible', timeout: 10000 });
	const optionTexts = (await popper.locator('button.v-list-item').allTextContents()).map((text) => text.trim());
	assert.ok(optionTexts.some((text) => text.includes(previewTemplates.short.name)), `S1: readable matching template names are listed (${JSON.stringify(optionTexts)})`);
	assert.ok(optionTexts.some((text) => text.includes(previewTemplates.pages.name)), `S1: every readable matching template is listed (${JSON.stringify(optionTexts)})`);
	assert.ok(optionTexts.some((text) => text.includes(`E2E Support A ${tag}`)), 'S1: every readable template is offered, including one used by another collection');
	assert.ok(optionTexts.some((text) => text.includes(singleTemplate.name)), 'S1: every readable template is offered');
	await popper.locator('button.v-list-item', { hasText: previewTemplates.pages.name }).first().click();
	await page.waitForFunction(
		(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
		previewTemplates.pages.name,
		{ timeout: 10000 },
	);
	assert.equal(await field.locator('.v-select input').first().inputValue(), previewTemplates.pages.name, 'S1: choosing a name selects that readable template');

	const patchRequestPromise = page.waitForRequest((request) => request.method() === 'PATCH' && request.url().includes('/collections/pdf_audit_records'));
	const saveResponsePromise = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/collections/pdf_audit_records'));
	await page.getByRole('button', { name: /^(Guardar|Save)$/ }).first().click();
	const patchRequest = await patchRequestPromise;
	const patchBody = patchRequest.postDataJSON();
	assert.equal(patchBody?.meta?.pdf_studio_template, previewTemplates.pages.id, 'S1: native Guardar sends the selected template id in collection metadata');
	assert.ok((await saveResponsePromise).ok(), 'S1: native Guardar persists the collection metadata');
	assert.equal(await getCollectionTemplate(api, 'pdf_audit_records'), previewTemplates.pages.id, 'S1: the assignment is saved for the collection');

	await page.reload();
	await ensureStudioReady(page);
	await field.waitFor({ state: 'visible', timeout: 20000 });
	await field.locator('.v-select input').first().waitFor({ state: 'attached', timeout: 20000 });
	await page.waitForFunction(
		(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
		previewTemplates.pages.name,
		{ timeout: 10000 },
	);
	assert.equal(await field.locator('.v-select input').first().inputValue(), previewTemplates.pages.name, 'S1: reload shows the saved template name');
	assert.equal(await getCollectionTemplate(api, 'pdf_audit_records'), previewTemplates.pages.id, 'S1: reload keeps the saved assignment');
});

test('S2: an unassigned collection is refused for preview, PDF, merged and ZIP even when readable templates exist', async () => {
	await setCollectionTemplate(api, 'pdf_themes', null);
	const templates = await api.get('/items/pdf_templates?fields=id&limit=100');
	const readable = templates?.data ?? [];
	assert.ok(readable.some((row) => Number(row.id) === Number(singleTemplate.id)), 'a readable fixture template exists');

	const id = encodeURIComponent(String(themeId));
	const paths = [
		`/pdf-studio/preview/pdf_themes/${id}`,
		`/pdf-studio/document/pdf_themes/${id}`,
		`/pdf-studio/document/pdf_themes?id=${id}&output=merged`,
		`/pdf-studio/document/pdf_themes?id=${id}&output=zip`,
	];

	for (const path of paths) {
		const result = await endpointGet(path);
		assert.equal(result.status, 500, `S2: ${path} refuses an unassigned collection`);
		assert.match(result.contentType, /application\/json/i, `S2: ${path} answers JSON, not a document`);
		assert.equal(result.body?.errors?.[0]?.extensions?.code, 'PDF_STUDIO_INVALID_CONFIGURATION', `S2: ${path} reports an invalid configuration`);
		const message = result.body?.errors?.[0]?.message ?? '';
		assert.ok(message.includes('pdf_themes') && /no tiene ninguna plantilla de PDF Studio asignada/.test(message), `S2: ${path} explains the collection has no assigned template (${message})`);
		assert.ok(message.includes('Plantilla PDF'), `S2: ${path} names the Plantilla PDF configuration (${message})`);
	}
});

test('S2: a conflicting template query is refused on preview, PDF, merged and ZIP', async () => {
	await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
	const assigned = previewTemplates.short.id;
	const conflicting = previewTemplates.pages.id;
	const paths = [
		`/pdf-studio/preview/pdf_audit_records/1?template=${conflicting}`,
		`/pdf-studio/document/pdf_audit_records/1?template=${conflicting}`,
		`/pdf-studio/document/pdf_audit_records?id=1,2&output=merged&template=${conflicting}`,
		`/pdf-studio/document/pdf_audit_records?id=1,2&output=zip&template=${conflicting}`,
	];

	for (const path of paths) {
		const result = await endpointGet(path);
		assert.equal(result.status, 400, `S2: ${path} refuses a template override`);
		assert.match(result.contentType, /application\/json/i, `S2: ${path} answers JSON, not a document`);
		assert.equal(result.body?.errors?.[0]?.extensions?.code, 'PDF_STUDIO_REQUEST_INVALID', `S2: ${path} reports an invalid request`);
		const message = result.body?.errors?.[0]?.message ?? '';
		assert.equal(message, `PDF Studio usa la plantilla asignada a la colección "pdf_audit_records"; se rechaza el parámetro template "${conflicting}". Quita el parámetro template y vuelve a intentarlo.`);
		assert.doesNotMatch(message, new RegExp(`\\b${assigned}\\b`), `S2: ${path} must not disclose the assigned id`);
	}
});

test('S2/S3: an unassigned collection disables the item actions with the localized explanation and the API still refuses', async () => {
	await setCollectionTemplate(api, 'pdf_audit_records', null);
	const tracked = trackAppRequests(page);

	try {
		await page.goto(`${E2E_URL}/admin/content/pdf_audit_records/1`);
		await ensureStudioReady(page);
		const actions = page.locator('[data-field="pdf_actions"] .actions');
		const previewButton = actions.locator('.action-preview button').first();
		await previewButton.waitFor({ state: 'attached', timeout: 20000 });
		await page.waitForFunction(
			() => document.querySelector('[data-field="pdf_actions"] .actions .action-preview button')?.disabled === true,
			null,
			{ timeout: 20000 },
		);

		assert.equal(await previewButton.isDisabled(), true, 'S3: Preview is disabled for an unassigned collection');
		assert.equal(await actions.locator('.action-download button').first().isDisabled(), true, 'S3: Download PDF is disabled for an unassigned collection');
		assert.equal(await page.locator('select[id$="-template-choice"]').count(), 0, 'S3: the item actions render no template picker');
		const hint = actions.locator('p.hint[role="status"]').first();
		await hint.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(
			(await hint.innerText()).trim(),
			COLLECTION_UNASSIGNED_HINT,
			'S2/S3: the item actions show the exact localized unassigned explanation',
		);
		assert.equal(tracked.endpoints.length, 0, 'S3: the disabled item actions send no PDF Studio request');
		assert.equal(await page.locator('dialog.preview-dialog[open]').count(), 0, 'S2: no preview opens without an assignment');
		tracked.assertNoMetadataWrites();

		for (const path of ['/pdf-studio/preview/pdf_audit_records/1', '/pdf-studio/document/pdf_audit_records/1']) {
			const result = await endpointGet(path);
			assert.equal(result.status, 500, `S2/S3: ${path} still refuses an unassigned collection`);
			assert.match(result.contentType, /application\/json/i, `S2/S3: ${path} still answers JSON`);
			assert.equal(result.body?.errors?.[0]?.extensions?.code, 'PDF_STUDIO_INVALID_CONFIGURATION', `S2/S3: ${path} still reports an invalid configuration`);
			assert.equal(
				result.body?.errors?.[0]?.message,
				unassignedApiMessage('pdf_audit_records'),
				`S2/S3: ${path} still returns the exact Spanish unassigned diagnostic`,
			);
		}
	} finally {
		tracked.stop();
	}
});

test('S2/S3: an unassigned collection disables the sidebar actions with the localized explanation and the API still refuses', async () => {
	await setCollectionTemplate(api, 'pdf_templates', null);
	const tracked = trackAppRequests(page);

	try {
		await openTemplateCollection();
		await selectRows(e2eTemplates.selected);
		await openSidebar();
		const sidebar = page.locator('.pdf-collection-sidebar');
		const mergeButton = sidebar.getByRole('button', { name: 'Combinar y descargar PDF', exact: true });
		await page.waitForFunction(
			() => {
				const button = [...document.querySelectorAll('.pdf-collection-sidebar button')].find(
					(candidate) => candidate.textContent?.trim() === 'Combinar y descargar PDF',
				);

				return button?.disabled === true;
			},
			null,
			{ timeout: 20000 },
		);

		assert.equal(await mergeButton.isDisabled(), true, 'S3: merge is disabled for an unassigned collection');
		assert.equal(await sidebar.getByRole('button', { name: 'Descargar ZIP', exact: true }).isDisabled(), true, 'S3: ZIP is disabled for an unassigned collection');
		assert.equal(await page.locator('.pdf-collection-sidebar select').count(), 0, 'S3: the collection sidebar renders no template picker');
		const hint = sidebar.locator('p.pdf-hint[role="status"]').first();
		await hint.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(
			(await hint.innerText()).trim(),
			COLLECTION_UNASSIGNED_HINT,
			'S2/S3: the sidebar shows the exact localized unassigned explanation',
		);
		assert.equal(tracked.endpoints.length, 0, 'S3: the disabled sidebar actions send no PDF Studio request');
		tracked.assertNoMetadataWrites();

		const ids = `${e2eTemplates.a},${e2eTemplates.b}`;
		for (const [label, path] of [
			['merged', `/pdf-studio/document/pdf_templates?id=${ids}&output=merged`],
			['ZIP', `/pdf-studio/document/pdf_templates?id=${ids}&output=zip`],
		]) {
			const result = await endpointGet(path);
			assert.equal(result.status, 500, `S2/S3: ${label} still refuses an unassigned collection`);
			assert.match(result.contentType, /application\/json/i, `S2/S3: ${label} still answers JSON`);
			assert.equal(result.body?.errors?.[0]?.extensions?.code, 'PDF_STUDIO_INVALID_CONFIGURATION', `S2/S3: ${label} still reports an invalid configuration`);
			assert.equal(
				result.body?.errors?.[0]?.message,
				unassignedApiMessage('pdf_templates'),
				`S2/S3: ${label} still returns the exact Spanish unassigned diagnostic`,
			);
		}
	} finally {
		tracked.stop();
	}
});

test('S1/S2/S3: an API-only reader without app_access reads assigned preview, PDF, ZIP and merge but cannot change the collection assignment', async () => {
	const previousAssignments = {
		pdf_audit_records: await getCollectionTemplate(api, 'pdf_audit_records'),
		pdf_templates: await getCollectionTemplate(api, 'pdf_templates'),
	};
	let apiUser;

	try {
		await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
		await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.a);
		apiUser = await createReadOnlyApiUser(api, {
			collections: ['pdf_audit_records', 'pdf_templates', 'pdf_themes'],
			tag,
		});
		assert.equal(apiUser.policy?.app_access, false, 'S3: the temporary policy has no app access');
		assert.equal(apiUser.policy?.admin_access, false, 'S3: the temporary policy has no admin access');

		const userToken = await loginApiWith(apiUser.email, apiUser.password);
		const systemRead = await requestAs(userToken, '/collections/pdf_audit_records?fields=meta.pdf_studio_template');
		assert.equal(systemRead.status, 403, 'S3: the API-only user cannot read directus_collections');
		for (const collection of ['pdf_audit_records', 'pdf_templates', 'pdf_themes']) {
			const read = await requestAs(userToken, `/items/${collection}?limit=1&fields=id`);
			assert.equal(read.status, 200, `S3: the API-only user can read ${collection}`);
		}

		const denied = await requestAs(userToken, '/collections/pdf_audit_records', {
			method: 'PATCH',
			body: { meta: { pdf_studio_template: previewTemplates.pages.id } },
		});
		assert.equal(denied.status, 403, 'S1/S3: the API-only user cannot change the collection template assignment');
		assert.equal(await getCollectionTemplate(api, 'pdf_audit_records'), previewTemplates.short.id, 'S1/S3: the denied write leaves the assignment unchanged');

		const preview = await requestAs(userToken, '/pdf-studio/preview/pdf_audit_records/1');
		assert.equal(preview.status, 200, 'S2/S3: the configured preview works for the API-only reader');
		assert.match(preview.contentType, /text\/html/i, 'S2/S3: the preview answers HTML');
		assert.ok(preview.text.includes(previewTemplates.short.marker), 'S2/S3: the preview renders the assigned template');

		const pdf = await requestAs(userToken, '/pdf-studio/document/pdf_audit_records/1');
		assert.equal(pdf.status, 200, 'S2/S3: the configured PDF works for the API-only reader');
		assert.match(pdf.contentType, /application\/pdf/i, 'S2/S3: the PDF answers a PDF document');
		assert.equal(pdf.bytes.subarray(0, 5).toString('latin1'), '%PDF-', 'S2/S3: the reader receives the PDF bytes');

		const ids = `${e2eTemplates.a},${e2eTemplates.b}`;
		const zip = await requestAs(userToken, `/pdf-studio/document/pdf_templates?id=${ids}&output=zip`);
		assert.equal(zip.status, 200, 'S2/S3: the configured ZIP works for the API-only reader');
		assert.match(zip.contentType, /application\/zip/i, 'S2/S3: the ZIP answers a ZIP document');
		assert.equal(zip.bytes.subarray(0, 2).toString('latin1'), 'PK', 'S2/S3: the reader receives the ZIP bytes');
		const zipText = zip.bytes.toString('latin1');
		assert.match(zipText, /0001\.pdf/);
		assert.match(zipText, /0002\.pdf/);

		const merged = await requestAs(userToken, `/pdf-studio/document/pdf_templates?id=${ids}&output=merged`);
		assert.equal(merged.status, 200, 'S2/S3: the configured merge works for the API-only reader');
		assert.match(merged.contentType, /application\/pdf/i, 'S2/S3: the merged answer is a PDF document');
		assert.equal(merged.bytes.subarray(0, 5).toString('latin1'), '%PDF-', 'S2/S3: the reader receives the merged PDF bytes');
		assert.match(merged.headers.get('content-disposition') ?? '', /2-documents\.pdf/, 'S2/S3: the merged answer keeps the batch filename');
	} finally {
		if (apiUser) await apiUser.cleanup();
		await setCollectionTemplate(api, 'pdf_audit_records', previousAssignments.pdf_audit_records);
		await setCollectionTemplate(api, 'pdf_templates', previousAssignments.pdf_templates);
	}
});

test('S50/S3: the PDF page fits the viewport with one canvas across mobile, landscape, tablet and desktop and keeps zoom, pan and refit working', async () => {
	await withPreviewSession({ deviceScaleFactor: 1.25 }, async (previewPage) => {
		await openRecordPreview(previewPage, previewTemplates.short);

		const initial = await measurePreview(previewPage);
		assertPageFits(initial, 'desktop 1440x900');
		assertScreenText(initial, previewTemplates.short.marker, 'desktop 1440x900');
		assert.equal(initial.pageCount, '1', 'a short template renders one page');
		await assertPagePaint(previewPage, initial, 'desktop 1440x900');
		const fitLabels = { 'desktop 1440x900': initial.zoomLabel };

		for (const [label, size] of [
			['tablet 820x1180', { width: 820, height: 1180 }],
			['tablet 768x1024', { width: 768, height: 1024 }],
			['landscape 719x354', { width: 719, height: 354 }],
			['mobile 354x719', { width: 354, height: 719 }],
			['mobile 320x719', { width: 320, height: 719 }],
			['desktop 1440x900', { width: 1440, height: 900 }],
		]) {
			await resizePreviewTo(previewPage, size);
			const resized = await measurePreview(previewPage);
			fitLabels[label] = resized.zoomLabel;
			assertPageFits(resized, label);
			await assertPagePaint(previewPage, resized, label);
		}

		// Zoom (three steps, like the reported 320x719 case), pan, resize while zoomed and return to fit.
		await resizePreviewTo(previewPage, { width: 320, height: 719 });
		const mobileFit = await measurePreview(previewPage);
		const mobileFitLabel = mobileFit.zoomLabel;
		for (let step = 0; step < 3; step += 1) {
			await clickPreviewControl(previewPage, ZOOM_IN_BUTTON);
			await waitForPreviewStable(previewPage);
		}

		const zoomed = await measurePreview(previewPage);
		assert.ok(
			Number.parseInt(zoomed.zoomLabel, 10) > Number.parseInt(mobileFitLabel, 10),
			`zooming in raises the percentage above the fit value (${zoomed.zoomLabel} vs ${mobileFitLabel})`,
		);
		assert.ok(
			zoomed.canvas.backingWidth > mobileFit.canvas.backingWidth,
			`zooming in re-renders the page at a higher backing resolution (${zoomed.canvas.backingWidth}px vs ${mobileFit.canvas.backingWidth}px)`,
		);
		assert.ok(
			zoomed.stageScroll.scrollWidth > zoomed.stageScroll.clientWidth || zoomed.stageScroll.scrollHeight > zoomed.stageScroll.clientHeight,
			'zooming in makes the stage scroll',
		);
		assertSingleCanvas(zoomed, 'zoomed 320x719');
		assertCanvasMatchesFrame(zoomed, 'zoomed 320x719');
		assertBackingResolution(zoomed, 'zoomed 320x719');
		await assertPagePaint(previewPage, zoomed, 'zoomed 320x719');

		await panToEnd(previewPage);
		const panned = await measurePreview(previewPage);
		const pannedClientRight = panned.stage.x + panned.stageBorder.left + panned.stageScroll.clientWidth;
		const pannedClientBottom = panned.stage.y + panned.stageBorder.top + panned.stageScroll.clientHeight;
		assert.ok(
			panned.frame.right <= pannedClientRight + 1 && panned.frame.right >= pannedClientRight - 20,
			`pan right reaches the sheet edge without hiding content (${panned.frame.right} vs ${pannedClientRight})`,
		);
		assert.ok(
			panned.frame.bottom <= pannedClientBottom + 1 && panned.frame.bottom >= pannedClientBottom - 20,
			`pan down reaches the sheet bottom without hiding content (${panned.frame.bottom} vs ${pannedClientBottom})`,
		);
		assertSingleCanvas(panned, 'zoomed 320x719 panned');
		assertCanvasMatchesFrame(panned, 'zoomed 320x719 panned');
		await assertPagePaint(previewPage, panned, 'zoomed 320x719 panned');

		await resizePreviewTo(previewPage, { width: 820, height: 1180 });
		const resizedZoomed = await measurePreview(previewPage);
		assert.ok(
			resizedZoomed.dialog.x >= -0.5 && resizedZoomed.dialog.right <= resizedZoomed.viewport.width + 0.5,
			'zoomed preview stays inside the resized viewport',
		);
		assertSingleCanvas(resizedZoomed, 'resized while zoomed 820x1180');
		assertCanvasMatchesFrame(resizedZoomed, 'resized while zoomed 820x1180');

		await clickPreviewControl(previewPage, FIT_PAGE_BUTTON);
		await waitForPreviewStable(previewPage);
		const refit = await measurePreview(previewPage);
		assert.equal(refit.zoomLabel, fitLabels['tablet 820x1180'], 'Fit page restores the fit percentage for the current viewport');
		assert.equal(refit.stageScroll.scrollLeft, 0, 'Fit page resets the horizontal pan');
		assert.equal(refit.stageScroll.scrollTop, 0, 'Fit page resets the vertical pan');
		assertPageFits(refit, 'tablet 820x1180 after Fit page');
		await assertPagePaint(previewPage, refit, 'tablet 820x1180 after Fit page');

		// Zoom out keeps the localized label and stays centered below the fit scale.
		await clickPreviewControl(previewPage, ZOOM_OUT_BUTTON);
		await waitForPreviewStable(previewPage);
		const zoomedOut = await measurePreview(previewPage);
		assert.ok(
			Number.parseInt(zoomedOut.zoomLabel, 10) < Number.parseInt(refit.zoomLabel, 10),
			`zooming out lowers the percentage below the fit value (${zoomedOut.zoomLabel} vs ${refit.zoomLabel})`,
		);
		assertPageFits(zoomedOut, 'tablet 820x1180 zoomed out');

		// Fit width spans the wide desktop stage, which needs more zoom than Fit page.
		await resizePreviewTo(previewPage, { width: 1440, height: 900 });
		await clickPreviewControl(previewPage, FIT_PAGE_BUTTON);
		await waitForPreviewStable(previewPage);
		const desktopFit = await measurePreview(previewPage);
		await clickPreviewSelector(previewPage, '.fit-width');
		await waitForPreviewStable(previewPage);
		const fitWidth = await measurePreview(previewPage);
		assert.ok(
			Number.parseInt(fitWidth.zoomLabel, 10) > Number.parseInt(desktopFit.zoomLabel, 10),
			`Fit width zooms past Fit page on a wide stage (${fitWidth.zoomLabel} vs ${desktopFit.zoomLabel})`,
		);
		assert.ok(fitWidth.stageScroll.scrollWidth <= fitWidth.stageScroll.clientWidth, 'Fit width leaves no horizontal scrollbar');
		assert.ok(
			Math.abs(fitWidth.frame.width - fitWidth.stageScroll.clientWidth) <= 8,
			`Fit width spans the stage width (${fitWidth.frame.width} vs ${fitWidth.stageScroll.clientWidth})`,
		);
		assert.ok(
			Math.abs(fitWidth.frame.width / fitWidth.frame.height - A4_PORTRAIT_RATIO) <= 0.03,
			'Fit width keeps the A4 page proportions',
		);
		assertSingleCanvas(fitWidth, 'fit width 1440x900');
		assertCanvasMatchesFrame(fitWidth, 'fit width 1440x900');
		assertTextLayer(fitWidth, 'fit width 1440x900');
	});
});

test('S1/S2/S3: mobile 320x719 at DPR 2 paints the whole page and keeps zoom, pan, rotate, fit width and refit working', async () => {
	await withPreviewSession({ isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width: 320, height: 719 } }, async (previewPage) => {
		await openRecordPreview(previewPage, previewTemplates.short);

		const fit = await measurePreview(previewPage);
		const fitLabel = fit.zoomLabel;
		assert.ok(
			Math.abs(fit.dialog.width - 320) <= 1 && Math.abs(fit.dialog.height - 719) <= 1,
			`mobile dialog is full-screen (${JSON.stringify(fit.dialog)})`,
		);
		assert.ok(fit.dialog.x <= 0.5 && fit.dialog.y <= 0.5, 'mobile dialog starts at the viewport origin');
		assert.equal(fit.devicePixelRatio, 2, 'mobile emulation runs at device pixel ratio 2');
		assertPageFits(fit, 'mobile 320x719');
		assertScreenText(fit, previewTemplates.short.marker, 'mobile 320x719');
		assert.ok(
			(await selectTextLayer(previewPage)).replace(TEXT_MARKER_SPACE, '').includes(previewTemplates.short.marker),
			'mobile 320x719: the page text can be selected from the text layer',
		);
		await assertPagePaint(previewPage, fit, 'mobile 320x719');

		for (let step = 0; step < 3; step += 1) {
			await clickPreviewControl(previewPage, ZOOM_IN_BUTTON);
			await waitForPreviewStable(previewPage);
		}
		const zoomed = await measurePreview(previewPage);
		assert.ok(
			Number.parseInt(zoomed.zoomLabel, 10) > Number.parseInt(fitLabel, 10),
			`mobile zoom raises the percentage above the fit value (${zoomed.zoomLabel} vs ${fitLabel})`,
		);
		assert.ok(
			zoomed.canvas.backingWidth > fit.canvas.backingWidth,
			`mobile zoom re-renders the page at a higher backing resolution (${zoomed.canvas.backingWidth}px vs ${fit.canvas.backingWidth}px)`,
		);
		assert.ok(
			zoomed.stageScroll.scrollWidth > zoomed.stageScroll.clientWidth || zoomed.stageScroll.scrollHeight > zoomed.stageScroll.clientHeight,
			'mobile zoom makes the stage scroll',
		);
		assertSingleCanvas(zoomed, 'mobile zoomed 320x719');
		assertCanvasMatchesFrame(zoomed, 'mobile zoomed 320x719');
		assertBackingResolution(zoomed, 'mobile zoomed 320x719');
		await assertPagePaint(previewPage, zoomed, 'mobile zoomed 320x719');

		await panToEnd(previewPage);
		const panned = await measurePreview(previewPage);
		assert.ok(panned.stageScroll.scrollLeft > 0 || panned.stageScroll.scrollTop > 0, 'the mobile stage panned');
		assertSingleCanvas(panned, 'mobile zoomed panned');
		assertCanvasMatchesFrame(panned, 'mobile zoomed panned');
		await assertPagePaint(previewPage, panned, 'mobile zoomed panned');

		await clickPreviewControl(previewPage, FIT_PAGE_BUTTON);
		await waitForPreviewStable(previewPage);
		const refit = await measurePreview(previewPage);
		assert.equal(refit.zoomLabel, fitLabel, 'mobile Fit page restores the fit percentage');
		assert.equal(refit.stageScroll.scrollLeft, 0, 'mobile Fit page resets the horizontal pan');
		assert.equal(refit.stageScroll.scrollTop, 0, 'mobile Fit page resets the vertical pan');
		assertPageFits(refit, 'mobile 320x719 after Fit page');
		await assertPagePaint(previewPage, refit, 'mobile 320x719 after Fit page');

		// One quarter turn swaps the printed page to landscape with a single active canvas.
		await rotatePageAndSettle(previewPage);
		const rotated = await measurePreview(previewPage);
		assert.ok(
			Math.abs(rotated.frame.width / rotated.frame.height - A4_LANDSCAPE_RATIO) <= 0.05,
			`rotating swaps the page to landscape proportions (${rotated.frame.width}x${rotated.frame.height})`,
		);
		assertSingleCanvas(rotated, 'mobile rotated 320x719');
		assertCanvasMatchesFrame(rotated, 'mobile rotated 320x719');
		assertTextLayer(rotated, 'mobile rotated 320x719');
		await assertPagePaint(previewPage, rotated, 'mobile rotated 320x719');

		await clickPreviewControl(previewPage, FIT_PAGE_BUTTON);
		await waitForPreviewStable(previewPage);
		const rotatedFit = await measurePreview(previewPage);
		assertPageFits(rotatedFit, 'mobile landscape 320x719 after Fit page', { ratio: A4_LANDSCAPE_RATIO });
		await assertPagePaint(previewPage, rotatedFit, 'mobile landscape 320x719 after Fit page');

		for (let step = 0; step < 3; step += 1) {
			await rotatePageAndSettle(previewPage);
		}
		await clickPreviewControl(previewPage, FIT_PAGE_BUTTON);
		await waitForPreviewStable(previewPage);
		const restoredFit = await measurePreview(previewPage);
		assertPageFits(restoredFit, 'mobile 320x719 after a full rotation');
		assertScreenText(restoredFit, previewTemplates.short.marker, 'mobile 320x719 after a full rotation');

		await clickPreviewSelector(previewPage, '.fit-width');
		await waitForPreviewStable(previewPage);
		const fitWidth = await measurePreview(previewPage);
		assert.ok(fitWidth.stageScroll.scrollWidth <= fitWidth.stageScroll.clientWidth, 'mobile Fit width leaves no horizontal scrollbar');
		assert.ok(
			Math.abs(fitWidth.frame.width - fitWidth.stageScroll.clientWidth) <= 8,
			`mobile Fit width spans the stage width (${fitWidth.frame.width} vs ${fitWidth.stageScroll.clientWidth})`,
		);
		assert.ok(
			Math.abs(fitWidth.frame.width / fitWidth.frame.height - A4_PORTRAIT_RATIO) <= 0.03,
			'mobile Fit width keeps the A4 page proportions',
		);
		assertSingleCanvas(fitWidth, 'mobile fit width 320x719');
		assertCanvasMatchesFrame(fitWidth, 'mobile fit width 320x719');
		assertTextLayer(fitWidth, 'mobile fit width 320x719');
		await assertPagePaint(previewPage, fitWidth, 'mobile fit width 320x719');
	});
});

test('S1/S3: a real multipage template navigates pages from the single downloaded PDF with one active canvas', async () => {
	await withPreviewSession({ deviceScaleFactor: 1 }, async (previewPage) => {
		const documents = trackDocumentResponses(previewPage);
		await openRecordPreview(previewPage, previewTemplates.pages);
		const markers = previewTemplates.pages.markers;

		const first = await measurePreview(previewPage);
		assert.equal(first.pageCount, '3', 'the three-section template renders a real three-page PDF');
		assert.equal(first.pageNumber, '1', 'the preview starts on page 1');
		assertPageFits(first, 'pages page 1');
		assertScreenText(first, markers[0], 'pages page 1');
		assertScreenTextAbsent(first, markers[1], 'pages page 1');
		const signatures = [await sampleBlocks(previewPage, visibleRegion(first), 16, 8)];

		await clickPreviewSelector(previewPage, '.page-next button');
		await waitForPreviewStable(previewPage);
		const second = await measurePreview(previewPage);
		assert.equal(second.pageNumber, '2', '.page-next advances to page 2');
		assert.equal(second.pageCount, '3', 'the page count stays at 3');
		assertSingleCanvas(second, 'pages page 2');
		assertCanvasMatchesFrame(second, 'pages page 2');
		assertTextLayer(second, 'pages page 2');
		assertScreenText(second, markers[1], 'pages page 2');
		assertScreenTextAbsent(second, markers[0], 'pages page 2');
		signatures.push(await sampleBlocks(previewPage, visibleRegion(second), 16, 8));

		await clickPreviewSelector(previewPage, '.page-next button');
		await waitForPreviewStable(previewPage);
		const third = await measurePreview(previewPage);
		assert.equal(third.pageNumber, '3', '.page-next advances to page 3');
		assert.equal(third.pageCount, '3', 'the page count stays at 3');
		assertSingleCanvas(third, 'pages page 3');
		assertCanvasMatchesFrame(third, 'pages page 3');
		assertScreenText(third, markers[2], 'pages page 3');
		assertScreenTextAbsent(third, markers[0], 'pages page 3');
		signatures.push(await sampleBlocks(previewPage, visibleRegion(third), 16, 8));

		for (let left = 0; left < signatures.length; left += 1) {
			for (let right = left + 1; right < signatures.length; right += 1) {
				assert.notDeepEqual(
					signatures[left],
					signatures[right],
					`page ${left + 1} and page ${right + 1} paint different pages`,
				);
			}
		}

		await clickPreviewSelector(previewPage, '.page-prev button');
		await waitForPreviewStable(previewPage);
		const backToSecond = await measurePreview(previewPage);
		assert.equal(backToSecond.pageNumber, '2', '.page-prev returns to page 2');
		assertSingleCanvas(backToSecond, 'pages back on page 2');
		assertScreenText(backToSecond, markers[1], 'pages back on page 2');
		assert.deepEqual(
			await sampleBlocks(previewPage, visibleRegion(backToSecond), 16, 8),
			signatures[1],
			'returning to page 2 repaints the same page',
		);
		// The theme's text-transform reaches the rendered heading, so the extracted text
		// carries the transformed case; compare case-folded (editable-themes contract).
		assert.equal(
			(await selectTextLayer(previewPage)).replace(TEXT_MARKER_SPACE, '').toUpperCase().includes(markers[1].toUpperCase()),
			true,
			'the navigated page text can be selected from the text layer',
		);
		assert.equal(documents.urls.length, 1, 'navigating pages reuses the single downloaded PDF');
	});
});

test('S2/S3: preview reuses the downloaded PDF bytes, disposes its PDF.js worker on close and reopens cleanly', async () => {
	await withPreviewSession({ deviceScaleFactor: 1 }, async (previewPage) => {
		const documents = trackDocumentResponses(previewPage);
		const externalRequests = [];
		previewPage.on('request', (request) => {
			const url = request.url();

			if (!url.startsWith(E2E_URL) && !url.startsWith('blob:') && !url.startsWith('data:')) externalRequests.push(url);
		});
		const workers = () => previewPage.evaluate(() => window.__previewWorkers ?? { created: 0, terminated: 0, live: 0, urls: [] });

		await openRecordPreview(previewPage, previewTemplates.short);
		const opened = await workers();
		assert.ok(opened.created >= 1, 'the preview starts a PDF.js worker');
		assert.ok(opened.live >= 1, 'the worker is live while the preview is open');
		assert.ok(
			opened.urls.every((url) => url.startsWith(E2E_URL) || url.startsWith('blob:')),
			`the PDF.js worker is packaged locally, never fetched from a CDN (${JSON.stringify(opened.urls)})`,
		);
		assert.equal(documents.urls.length, 1, 'opening the preview downloads the PDF once');
		const fetched = await documents.ready();
		assert.equal(fetched.subarray(0, 5).toString('latin1'), '%PDF-', 'the preview renders the authenticated PDF response');

		const downloadPromise = previewPage.waitForEvent('download', { timeout: 30000 });
		await clickPreviewSelector(previewPage, '.preview-download button');
		const download = await downloadPromise;
		const downloaded = await readFile(await download.path());
		assert.match(download.suggestedFilename(), /\.pdf$/, 'the preview download keeps the PDF attachment name');
		assert.equal(downloaded.subarray(0, 5).toString('latin1'), '%PDF-');
		assert.ok(downloaded.equals(fetched), 'the preview download is the exact PDF the viewer already fetched');
		assert.equal(documents.urls.length, 1, 'downloading does not request the document a second time');

		const openTab = previewPage.locator('dialog.preview-dialog[open] .open-tab');
		assert.equal(await openTab.count(), 1, 'the dialog offers to open the same PDF in a new tab');
		assert.equal(await openTab.getAttribute('target'), '_blank');
		assert.match((await openTab.getAttribute('rel')) ?? '', /noopener/);
		const href = await openTab.getAttribute('href');
		assert.match(href ?? '', /^blob:/, 'open-tab points at a temporary PDF URL');
		const tabPayload = await previewPage.evaluate((url) => window.__previewObjectUrlBytes?.(url) ?? null, href);
		assert.ok(typeof tabPayload === 'string' && tabPayload.length > 0, 'the new-tab URL was created from a Blob payload');
		const tabBytes = Buffer.from(tabPayload, 'base64');
		assert.ok(tabBytes.equals(fetched), 'the new-tab link serves the same generated PDF bytes');

		await clickPreviewControl(previewPage, CLOSE_PREVIEW_BUTTON);
		await previewPage.locator('dialog.preview-dialog[open]').waitFor({ state: 'hidden', timeout: 15000 });
		await previewPage.waitForFunction(() => (window.__previewWorkers?.live ?? 0) === 0, null, { timeout: 15000 });
		const closed = await workers();
		assert.equal(closed.live, 0, 'closing the preview disposes the PDF.js worker');
		assert.equal(closed.terminated, closed.created, 'every worker created for the preview was terminated');

		await reopenRecordPreview(previewPage);
		const reopened = await workers();
		assert.ok(reopened.created > closed.created, 'reopening starts a PDF.js worker again');
		assert.ok(reopened.live >= 1, 'the reopened preview has a live worker');
		const again = await measurePreview(previewPage);
		assertPageFits(again, 'reopened preview');
		assertScreenText(again, previewTemplates.short.marker, 'reopened preview');
		await assertPagePaint(previewPage, again, 'reopened preview');

		await clickPreviewControl(previewPage, CLOSE_PREVIEW_BUTTON);
		await previewPage.locator('dialog.preview-dialog[open]').waitFor({ state: 'hidden', timeout: 15000 });
		await previewPage.waitForFunction(() => (window.__previewWorkers?.live ?? 0) === 0, null, { timeout: 15000 });

		assert.deepEqual(externalRequests, [], 'the preview loads no remote script, worker or CDN resource');
	});
});

test('S52: record actions pair a filled Preview with an outlined Download PDF, each with a leading icon', async () => {
	await page.goto(`${E2E_URL}/admin/content/pdf_audit_records/1`);
	await ensureStudioReady(page);
	await page.locator('.action-preview button').first().waitFor({ timeout: 20000 });

	const actions = await page.evaluate(() => {
		const describe = (selector) => {
			const button = document.querySelector(`${selector} button`);
			const host = button?.closest('.v-button') ?? null;
			const icon = host?.querySelector('.v-icon') ?? null;
			const glyph = icon?.querySelector('i[data-icon]') ?? null;
			const style = button ? getComputedStyle(button) : null;
			const box = icon?.getBoundingClientRect() ?? null;

			return {
				found: Boolean(button),
				hostClass: host?.getAttribute('class') ?? '',
				buttonClass: button?.getAttribute('class') ?? '',
				background: style?.backgroundColor ?? '',
				iconGlyph: glyph?.getAttribute('data-icon') ?? '',
				iconWidth: Math.round(box?.width ?? 0),
				iconHeight: Math.round(box?.height ?? 0),
			};
		};

		return { preview: describe('.action-preview'), download: describe('.action-download') };
	});

	assert.equal(actions.preview.found, true, 'the record page renders the Preview action');
	assert.equal(actions.download.found, true, 'the record page renders the Download PDF action');
	assert.match(actions.preview.hostClass, /\bv-button\b/, 'Preview is a Directus v-button');
	assert.match(actions.download.hostClass, /\bv-button\b/, 'Download PDF is a Directus v-button');
	assert.equal(await page.locator('.action-preview').getByRole('button', { name: 'Vista previa', exact: true }).count(), 1, 'Preview keeps exactly its localized accessible name');
	assert.equal(await page.locator('.action-download').getByRole('button', { name: 'Descargar PDF', exact: true }).count(), 1, 'Download PDF keeps exactly its localized accessible name');

	// Filled primary Preview vs outlined Download PDF: a different variant, not the same look.
	assert.equal(actions.download.buttonClass.split(/\s+/).includes('outlined'), true, 'Download PDF uses the outlined variant');
	assert.equal(actions.preview.buttonClass.split(/\s+/).includes('outlined'), false, 'Preview keeps the filled primary variant');
	assert.notEqual(actions.preview.background, actions.download.background, 'the two record actions paint different backgrounds');
	assert.equal(actions.download.background, 'rgba(0, 0, 0, 0)', 'the outlined variant paints no solid fill');
	assert.notEqual(actions.preview.background, 'rgba(0, 0, 0, 0)', 'the filled variant paints a solid fill');

	// A leading Material Symbol inside each text button.
	assert.equal(actions.preview.iconGlyph, 'visibility', 'Preview carries a leading visibility icon');
	assert.equal(actions.download.iconGlyph, 'download', 'Download PDF carries a leading download icon');
	for (const [label, icon] of [['Preview', actions.preview], ['Download PDF', actions.download]]) {
		assert.ok(icon.iconWidth >= 12 && icon.iconHeight >= 12, `${label}: the icon is rendered (${icon.iconWidth}x${icon.iconHeight})`);
	}
});

test('S52: mobile 320x719 keeps zoom, width, pages and close visible and puts the remaining preview actions in a collapsible sidebar', async () => {
	await withPreviewSession({ isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width: 320, height: 719 } }, async (previewPage) => {
		await openRecordPreview(previewPage, previewTemplates.short);
		const dialog = previewPage.locator('dialog.preview-dialog[open]');
		const sidebar = dialog.locator('.preview-sidebar');
		const toggle = dialog.locator('.sidebar-toggle button');

		// Collapsed by default, hidden for assistive technology, and never teleported out of the dialog.
		assert.equal(await previewPage.locator('.preview-sidebar').count(), 1, 'exactly one sidebar exists');
		assert.equal(await dialog.locator('.preview-sidebar').count(), 1, 'the sidebar lives inside the open native dialog');
		assert.equal(await sidebar.isVisible(), false, 'the preview sidebar starts collapsed');
		assert.equal(await sidebar.evaluate((element) => element.hidden), true, 'the collapsed sidebar is hidden, not only transparent');
		assert.equal(await toggle.count(), 1, 'the mobile toolbar offers the sidebar toggle');
		assert.equal(await toggle.isVisible(), true, 'the sidebar toggle is visible on a phone');
		assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'the collapsed toggle reports aria-expanded=false');
		const controlsId = await toggle.getAttribute('aria-controls');
		assert.ok(controlsId, 'the toggle names the sidebar it controls');
		assert.equal(await previewPage.locator(`#${controlsId}`).count(), 1, 'aria-controls points at the sidebar');
		assert.equal(
			await previewPage.locator(`#${controlsId}`).evaluate((element) => element.closest('dialog.preview-dialog[open]') !== null),
			true,
			'the controlled sidebar stays inside the native modal dialog',
		);

		// Only what is needed to read the PDF stays outside the sidebar.
		for (const [selector, label] of [
			['.page-prev button', 'previous page'],
			['.page-next button', 'next page'],
			['.page-indicator', 'page indicator'],
			['.zoom-button', 'zoom controls'],
			['.zoom-level', 'zoom percentage'],
			['.fit-width', 'Fit width'],
			['.dialog-close button', 'Close preview'],
			['.sidebar-toggle button', 'sidebar toggle'],
		]) {
			assert.equal(await dialog.locator(selector).first().isVisible(), true, `${label} stays visible on mobile`);
		}
		for (const selector of ['.fit-page', '.rotate-page button', '.preview-download button', '.open-tab a']) {
			assert.equal(await dialog.locator(selector).first().isVisible(), false, `${selector} waits inside the collapsed sidebar`);
		}

		// Opening moves focus into the sidebar and reveals the remaining actions.
		await toggle.click({ timeout: 10000 });
		await sidebar.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'the open toggle reports aria-expanded=true');
		assert.equal(
			await previewPage.evaluate(() => {
				const panel = document.querySelector('dialog.preview-dialog[open] .preview-sidebar');

				return Boolean(panel && document.activeElement && panel.contains(document.activeElement));
			}),
			true,
			'opening the sidebar moves focus into it',
		);
		for (const selector of ['.fit-page', '.rotate-page button', '.preview-download button', '.open-tab a']) {
			assert.equal(await dialog.locator(selector).first().isVisible(), true, `${selector} is revealed by the sidebar`);
		}
		await waitForPreviewStable(previewPage);
		assertPageFits(await measurePreview(previewPage), 'mobile 320x719 with the sidebar open');

		// Escape dismisses the sidebar only, not the dialog, and restores focus to the toggle.
		await previewPage.keyboard.press('Escape');
		await sidebar.waitFor({ state: 'hidden', timeout: 10000 });
		assert.equal(await dialog.count(), 1, 'Escape dismisses the sidebar before the dialog');
		assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'the toggle reports the sidebar closed after Escape');
		const focusOnToggle = () =>
			previewPage.evaluate(() => document.activeElement?.closest('.v-button')?.classList.contains('sidebar-toggle') ?? false);
		assert.equal(await focusOnToggle(), true, 'closing the sidebar returns focus to its toggle');

		// The toggle itself dismisses the open sidebar.
		await toggle.click({ timeout: 10000 });
		await sidebar.waitFor({ state: 'visible', timeout: 10000 });
		await toggle.click({ timeout: 10000 });
		await sidebar.waitFor({ state: 'hidden', timeout: 10000 });
		assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'the toggle collapses the sidebar again');

		// S54 supersedes S52: a sidebar action runs without dismissing the drawer, so a second click needs no reopen.
		const focusInSidebar = () =>
			previewPage.evaluate(() => {
				const panel = document.querySelector('dialog.preview-dialog[open] .preview-sidebar');

				return Boolean(panel && document.activeElement && panel.contains(document.activeElement));
			});
		const beforeRotate = await previewSignature(previewPage);
		await toggle.click({ timeout: 10000 });
		await sidebar.waitFor({ state: 'visible', timeout: 10000 });
		await dialog.locator('.rotate-page button').click({ timeout: 10000 });
		await waitForPreviewStable(previewPage, 30000, beforeRotate);
		assert.equal(await sidebar.isVisible(), true, 'S54: Rotate 90° keeps the drawer open');
		assert.equal(await focusInSidebar(), true, 'S54: focus stays on the drawer action after Rotate 90°');

		await dialog.locator('.fit-page').click({ timeout: 10000 });
		await waitForPreviewStable(previewPage);
		assert.equal(await sidebar.isVisible(), true, 'S54: Fit page keeps the drawer open');
		assert.equal(await focusInSidebar(), true, 'S54: focus stays in the drawer after Fit page');

		// Nothing is persisted: opening the sidebar writes no browser storage, and a reopen starts collapsed.
		const storageBefore = await previewPage.evaluate(() => ({
			local: Object.keys(localStorage).sort(),
			session: Object.keys(sessionStorage).sort(),
		}));
		await openPreviewSidebar(previewPage);
		const storageAfter = await previewPage.evaluate(() => ({
			local: Object.keys(localStorage).sort(),
			session: Object.keys(sessionStorage).sort(),
		}));
		assert.deepEqual(storageAfter, storageBefore, 'opening the sidebar writes nothing to browser storage');
		await dialog.getByRole('button', { name: CLOSE_PREVIEW_BUTTON }).first().click({ timeout: 10000 });
		await previewPage.locator('dialog.preview-dialog[open]').waitFor({ state: 'hidden', timeout: 15000 });
		await reopenRecordPreview(previewPage);
		assert.equal(
			await previewPage.locator('dialog.preview-dialog[open] .preview-sidebar').isVisible(),
			false,
			'reopening the preview starts with the sidebar collapsed again',
		);
		assert.equal(
			await previewPage.locator('dialog.preview-dialog[open] .sidebar-toggle button').getAttribute('aria-expanded'),
			'false',
		);
	});
});

test('S52: desktop keeps every preview action inline and resizing to a phone collapses the sidebar until asked', async () => {
	await withPreviewSession({ deviceScaleFactor: 1 }, async (previewPage) => {
		await openRecordPreview(previewPage, previewTemplates.short);
		const dialog = previewPage.locator('dialog.preview-dialog[open]');

		assert.equal(await dialog.locator('.sidebar-toggle').count(), 0, 'desktop renders no sidebar toggle');
		assert.equal(await dialog.locator('.preview-sidebar').isVisible(), true, 'the extra actions stay inline on desktop');
		for (const selector of [
			'.page-prev button',
			'.page-next button',
			'.zoom-button',
			'.zoom-level',
			'.fit-width',
			'.fit-page',
			'.rotate-page button',
			'.preview-download button',
			'.open-tab a',
			'.dialog-close button',
		]) {
			assert.equal(await dialog.locator(selector).first().isVisible(), true, `${selector} stays inline on desktop`);
		}

		// The same dialog at phone width: the toggle appears and the sidebar collapses.
		const desktopSignature = await previewSignature(previewPage);
		await previewPage.setViewportSize({ width: 320, height: 719 });
		await waitForPreviewStable(previewPage, 30000, desktopSignature);
		assert.equal(await dialog.locator('.sidebar-toggle button').isVisible(), true, 'the toggle appears at phone width');
		assert.equal(await dialog.locator('.preview-sidebar').isVisible(), false, 'the sidebar starts collapsed at phone width');
		assert.equal(await dialog.locator('.fit-page').isVisible(), false, 'Fit page moves inside the collapsed sidebar');

		// Back to desktop: every action is inline again and the toggle is gone.
		const phoneSignature = await previewSignature(previewPage);
		await previewPage.setViewportSize({ width: 1440, height: 900 });
		await waitForPreviewStable(previewPage, 30000, phoneSignature);
		assert.equal(await dialog.locator('.sidebar-toggle').count(), 0, 'the toggle disappears again on desktop');
		assert.equal(await dialog.locator('.preview-sidebar').isVisible(), true, 'the inline toolbar returns on desktop');
		assert.equal(await dialog.locator('.fit-page').isVisible(), true, 'Fit page is inline again on desktop');
	});
});

/**
 * S53: geometry of the preview header row, the close button and the toolbar rows.
 *
 * The dialog is measured from the live DOM: the close control's box against the title,
 * the toolbar's own box and every control row grouped by vertical centre, so a wrapped
 * toolbar can be checked for a single-control orphan row at an exact viewport size.
 */
async function measurePreviewHeader(targetPage) {
	return targetPage.evaluate(() => {
		const dialog = document.querySelector('dialog.preview-dialog[open]');
		const box = (element) => {
			if (!element) return null;
			const rect = element.getBoundingClientRect();

			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
		};
		const header = dialog?.querySelector('.dialog-header') ?? null;
		const title = header?.querySelector('h2') ?? null;
		const closeHost = dialog?.querySelector('.dialog-close') ?? null;
		const closeButton = closeHost?.querySelector('button') ?? null;
		const toolbar = dialog?.querySelector('.dialog-toolbar') ?? null;
		const stage = dialog?.querySelector('.preview-stage') ?? null;
		const controls = toolbar
			? [...toolbar.querySelectorAll('button, a')]
					.filter((element) => {
						const rect = element.getBoundingClientRect();

						return rect.width > 0 && rect.height > 0;
					})
					.map((element) => ({
						label: element.textContent.replace(/\s+/g, ' ').trim() || element.getAttribute('aria-label') || '',
						rect: box(element),
					}))
			: [];
		const rows = [];

		for (const control of controls) {
			const centerY = control.rect.y + control.rect.height / 2;
			let row = rows.find((candidate) => Math.abs(candidate.centerY - centerY) <= 6);

			if (!row) {
				row = { centerY, labels: [] };
				rows.push(row);
			}

			row.labels.push(control.label);
		}

		rows.sort((left, right) => left.centerY - right.centerY);

		return {
			dialog: box(dialog),
			header: box(header),
			title: box(title),
			close: box(closeButton),
			closeInHeader: Boolean(header && closeHost && header.contains(closeHost)),
			closeInToolbar: Boolean(toolbar && closeHost && toolbar.contains(closeHost)),
			closeInsideDialog: Boolean(dialog && closeButton && dialog.contains(closeButton)),
			toolbar: box(toolbar),
			toolbarOverflow: toolbar ? { scrollWidth: toolbar.scrollWidth, clientWidth: toolbar.clientWidth } : null,
			stage: box(stage),
			controls: controls.map((control) => control.rect),
			rows: rows.map((row) => ({ count: row.labels.length, labels: row.labels })),
		};
	});
}

/** One strict geometry contract for the close button in the title row (S53). */
function assertCloseSitsInHeader(measurement, label) {
	const { dialog, header, title, close, toolbar, toolbarOverflow, stage, rows, controls } = measurement;

	assert.ok(dialog && header && title && close && toolbar && stage, `${label}: the dialog, header, title, close, toolbar and stage are rendered`);
	assert.equal(measurement.closeInsideDialog, true, `${label}: the close control stays inside the native dialog`);
	assert.equal(measurement.closeInHeader, true, `${label}: the close control lives in the header row`);
	assert.equal(measurement.closeInToolbar, false, `${label}: the close control is not a toolbar item`);

	const titleCenterY = title.y + title.height / 2;
	const closeCenterY = close.y + close.height / 2;
	assert.ok(
		Math.abs(closeCenterY - titleCenterY) <= 3,
		`${label}: close is vertically aligned with the title (${closeCenterY.toFixed(1)} vs ${titleCenterY.toFixed(1)})`,
	);
	assert.ok(
		close.x >= title.right - 0.5,
		`${label}: close sits to the right of the title (${close.x.toFixed(1)} >= ${title.right.toFixed(1)})`,
	);
	assert.ok(
		close.right <= dialog.right + 0.5 && close.x >= dialog.x - 0.5 && close.y >= dialog.y - 0.5,
		`${label}: close stays inside the dialog bounds (${JSON.stringify(close)} inside ${JSON.stringify(dialog)})`,
	);
	assert.ok(
		close.bottom <= toolbar.y + 0.5,
		`${label}: the header row ends before the toolbar (${close.bottom.toFixed(1)} <= ${toolbar.y.toFixed(1)})`,
	);

	for (const control of controls) {
		const overlaps =
			close.x < control.right - 0.5 &&
			close.right > control.x + 0.5 &&
			close.y < control.bottom - 0.5 &&
			close.bottom > control.y + 0.5;
		assert.equal(overlaps, false, `${label}: close does not overlap any toolbar control`);
	}

	assert.ok(rows.length >= 1, `${label}: the toolbar renders at least one row`);
	for (const row of rows) {
		assert.ok(
			row.count >= 2,
			`${label}: no toolbar row holds a single orphan control (row of ${row.count}: ${row.labels.join(' | ')})`,
		);
	}
	assert.equal(
		rows.some((row) => row.labels.some((text) => /Cerrar vista previa|Close preview/i.test(text))),
		false,
		`${label}: the close control is not counted as a toolbar row`,
	);

	assert.ok(toolbarOverflow, `${label}: the toolbar reports its box`);
	assert.ok(
		toolbarOverflow.scrollWidth <= toolbarOverflow.clientWidth + 0.5,
		`${label}: the toolbar does not overflow horizontally (${toolbarOverflow.scrollWidth} <= ${toolbarOverflow.clientWidth})`,
	);
	assert.ok(
		toolbar.x >= dialog.x - 0.5 && toolbar.right <= dialog.right + 0.5,
		`${label}: the toolbar stays inside the dialog (${JSON.stringify(toolbar)} inside ${JSON.stringify(dialog)})`,
	);
	assert.ok(
		stage.y >= toolbar.bottom - 0.5,
		`${label}: the stage starts below the toolbar (${stage.y.toFixed(1)} >= ${toolbar.bottom.toFixed(1)})`,
	);
	assert.ok(stage.y >= close.bottom - 0.5, `${label}: the stage starts below the close row`);
	assert.ok(
		stage.bottom <= dialog.bottom + 0.5 && stage.x >= dialog.x - 0.5 && stage.right <= dialog.right + 0.5,
		`${label}: the stage stays inside the dialog (${JSON.stringify(stage)} inside ${JSON.stringify(dialog)})`,
	);
	assert.ok(stage.height >= 120, `${label}: the preview keeps a usable stage height (${stage.height.toFixed(1)}px)`);
}

test('S53: the preview close button aligns with the title on tablet and landscape, leaving no orphan toolbar row', async () => {
	await withPreviewSession({ viewport: { width: 768, height: 614 }, deviceScaleFactor: 1 }, async (previewPage) => {
		await openRecordPreview(previewPage, previewTemplates.short);
		const dialog = previewPage.locator('dialog.preview-dialog[open]');

		const tablet = await measurePreviewHeader(previewPage);
		assertCloseSitsInHeader(tablet, 'tablet 768x614');
		assertPageFits(await measurePreview(previewPage), 'tablet 768x614');
		assert.equal(
			await dialog.getByRole('button', { name: 'Cerrar vista previa', exact: true }).count(),
			1,
			'tablet 768x614: close keeps its localized accessible name',
		);

		await resizePreviewTo(previewPage, { width: 719, height: 320 });
		const landscape = await measurePreviewHeader(previewPage);
		assertCloseSitsInHeader(landscape, 'landscape 719x320');
		assertPageFits(await measurePreview(previewPage), 'landscape 719x320');
		assert.equal(
			await dialog.getByRole('button', { name: 'Cerrar vista previa', exact: true }).count(),
			1,
			'landscape 719x320: close keeps its localized accessible name',
		);

		// The close control stays reachable: it is enabled, keyboard focusable, and closes the preview.
		const closeButton = dialog.locator('.dialog-close button');
		assert.equal(await closeButton.isEnabled(), true, 'landscape 719x320: close is enabled');
		await closeButton.focus();
		assert.equal(
			await previewPage.evaluate(() => document.activeElement?.closest('.v-button')?.classList.contains('dialog-close') ?? false),
			true,
			'landscape 719x320: close is keyboard focusable',
		);
		await closeButton.click({ timeout: 10000 });
		await previewPage.locator('dialog.preview-dialog[open]').waitFor({ state: 'hidden', timeout: 15000 });
	});
});

/**
 * S54: geometry of the compact preview drawer, its local overlay and the page beside it.
 *
 * The drawer must float above the stage: absolute inside the stage grid area, a Directus
 * overlay covering exactly the stage box, and a visible strip of the page to its left.
 */
async function measureDrawer(targetPage) {
	return targetPage.evaluate(() => {
		const dialog = document.querySelector('dialog.preview-dialog[open]');
		const rect = (element) => {
			if (!element) return null;
			const box = element.getBoundingClientRect();

			return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
		};
		const stage = dialog?.querySelector('.preview-stage') ?? null;
		const frame = dialog?.querySelector('.preview-sheet-frame') ?? null;
		const drawer = dialog?.querySelector('.preview-sidebar') ?? null;
		const overlay = dialog?.querySelector('.preview-drawer-overlay') ?? null;
		const toggle = dialog?.querySelector('.sidebar-toggle button') ?? null;
		const stageRect = rect(stage);
		const frameRect = rect(frame);
		const drawerRect = rect(drawer);
		const overlayRect = rect(overlay);
		const probe = stageRect ? { x: stageRect.x + 12, y: stageRect.y + 12 } : null;
		const hit = probe ? document.elementFromPoint(probe.x, probe.y) : null;

		return {
			dialog: rect(dialog),
			stage: stageRect,
			frame: frameRect,
			drawer: drawerRect,
			overlay: overlayRect,
			drawerHidden: drawer?.hidden ?? null,
			drawerPosition: drawer ? getComputedStyle(drawer).position : '',
			drawerZIndex: drawer ? Number.parseInt(getComputedStyle(drawer).zIndex, 10) : 0,
			overlayPresent: Boolean(overlay),
			overlayActive: overlay ? overlay.classList.contains('active') : false,
			overlayPointerEvents: overlay ? getComputedStyle(overlay).pointerEvents : '',
			overlayZIndex: overlay ? Number.parseInt(getComputedStyle(overlay).zIndex, 10) : 0,
			overlayCoversStage: Boolean(
				overlayRect &&
					stageRect &&
					Math.abs(overlayRect.x - stageRect.x) <= 1 &&
					Math.abs(overlayRect.y - stageRect.y) <= 1 &&
					Math.abs(overlayRect.width - stageRect.width) <= 1 &&
					Math.abs(overlayRect.height - stageRect.height) <= 1,
			),
			overlayHit: Boolean(hit && overlay && (hit === overlay || overlay.contains(hit))),
			stageHit: Boolean(hit && stage && (hit === stage || stage.contains(hit))),
			visiblePageWidth:
				stageRect && frameRect && drawerRect
					? Math.max(0, Math.min(frameRect.right, drawerRect.x) - Math.max(frameRect.x, stageRect.x))
					: 0,
			toggleExpanded: toggle?.getAttribute('aria-expanded') ?? null,
		};
	});
}

/** One strict S54 overlay contract: the drawer floats above the untouched page. */
function assertDrawerOverlaysStage(drawerState, baseline, label) {
	const { dialog, stage, frame, drawer, overlay, overlayActive, overlayCoversStage, overlayHit, stageHit } = drawerState;

	assert.ok(dialog && stage && frame && drawer && overlay, `${label}: dialog, stage, frame, drawer and overlay are rendered`);
	assert.equal(drawerState.drawerHidden, false, `${label}: the drawer is open`);
	assert.equal(drawerState.drawerPosition, 'absolute', `${label}: the drawer is positioned out of flow (overlay)`);
	assert.equal(drawerState.overlayPresent, true, `${label}: the local Directus overlay is present`);
	assert.equal(overlayActive, true, `${label}: the local overlay is active while the drawer is open`);
	assert.equal(overlayCoversStage, true, `${label}: the overlay covers exactly the stage box (${JSON.stringify(overlay)} vs ${JSON.stringify(stage)})`);
	assert.equal(drawerState.overlayPointerEvents, 'auto', `${label}: the active overlay receives pointer events`);
	assert.equal(overlayHit, true, `${label}: the point over the page hits the overlay, not the page`);
	assert.equal(stageHit, false, `${label}: the page does not receive clicks while the drawer is open`);
	assert.ok(
		drawerState.drawerZIndex > drawerState.overlayZIndex,
		`${label}: the drawer paints above its overlay (${drawerState.drawerZIndex} > ${drawerState.overlayZIndex})`,
	);
	assert.ok(
		drawer.x >= stage.x - 0.5 && drawer.right <= stage.right + 0.5 && drawer.y >= stage.y - 0.5 && drawer.bottom <= stage.bottom + 0.5,
		`${label}: the drawer stays inside the stage box (${JSON.stringify(drawer)} inside ${JSON.stringify(stage)})`,
	);
	assert.ok(Math.abs(drawer.right - stage.right) <= 0.5, `${label}: the drawer is anchored to the right edge of the stage`);
	assert.ok(
		Math.abs(drawer.height - stage.height) <= 1,
		`${label}: the drawer spans the stage height (${drawer.height.toFixed(1)} vs ${stage.height.toFixed(1)})`,
	);
	assert.ok(drawer.x > stage.x + 40, `${label}: the drawer leaves the left part of the stage uncovered`);
	assert.ok(
		drawerState.visiblePageWidth >= 60,
		`${label}: the PDF stays visible beside the open drawer (${drawerState.visiblePageWidth.toFixed(1)}px visible)`,
	);

	// No geometry change: the stage, page, zoom, scroll box and canvas are exactly as before.
	assert.deepEqual(drawerState.stage, baseline.stage, `${label}: opening the drawer does not move or resize the stage`);
	assert.deepEqual(drawerState.frame, baseline.frame, `${label}: opening the drawer does not move or resize the page`);
}

test('S54: the compact preview drawer overlays the stage without changing PDF layout, and actions keep it open', async () => {
	await withPreviewSession({ viewport: { width: 490, height: 614 }, deviceScaleFactor: 2 }, async (previewPage) => {
		await openRecordPreview(previewPage, previewTemplates.short);
		const dialog = previewPage.locator('dialog.preview-dialog[open]');
		const drawer = dialog.locator('.preview-sidebar');
		const toggle = dialog.locator('.sidebar-toggle button');
		const focusInDrawer = () =>
			previewPage.evaluate(() => {
				const panel = document.querySelector('dialog.preview-dialog[open] .preview-sidebar');

				return Boolean(panel && document.activeElement && panel.contains(document.activeElement));
			});
		const focusOnToggle = () =>
			previewPage.evaluate(() => document.activeElement?.closest('.v-button')?.classList.contains('sidebar-toggle') ?? false);

		for (const [label, size] of [
			['narrow 490x614', { width: 490, height: 614 }],
			['phone 320x719', { width: 320, height: 719 }],
		]) {
			if (label !== 'narrow 490x614') {
				await resizePreviewTo(previewPage, size);
				assert.equal(await drawer.isVisible(), false, `${label}: the drawer starts collapsed after a resize`);
			}

			const baseline = await measurePreview(previewPage);
			const closed = await measureDrawer(previewPage);
			assert.equal(closed.drawerHidden, true, `${label}: the closed drawer is hidden`);
			assert.equal(closed.overlayActive, false, `${label}: the overlay is inactive while the drawer is closed`);
			assert.equal(closed.overlayHit, false, `${label}: the closed overlay lets clicks through to the page`);
			assert.equal(closed.stageHit, true, `${label}: the page receives clicks while the drawer is closed`);

			// Open: the drawer floats above the stage, and nothing about the PDF moves or rescales.
			await toggle.click({ timeout: 10000 });
			await drawer.waitFor({ state: 'visible', timeout: 10000 });
			await previewPage.waitForTimeout(700);
			const opened = await measurePreview(previewPage);
			const openDrawer = await measureDrawer(previewPage);
			assertDrawerOverlaysStage(openDrawer, baseline, label);
			assert.deepEqual(opened.stage, baseline.stage, `${label}: stage box is unchanged by the open drawer`);
			assert.deepEqual(opened.frame, baseline.frame, `${label}: page box is unchanged by the open drawer`);
			assert.equal(opened.zoomLabel, baseline.zoomLabel, `${label}: fit percentage is unchanged by the open drawer`);
			assert.equal(opened.pageNumber, baseline.pageNumber, `${label}: active page is unchanged by the open drawer`);
			assert.deepEqual(opened.canvas, baseline.canvas, `${label}: the page canvas is not re-rendered by the open drawer`);
			assert.deepEqual(opened.stageScroll, baseline.stageScroll, `${label}: the stage scroll box and offsets are unchanged by the open drawer`);
			assert.equal(openDrawer.toggleExpanded, 'true', `${label}: the toggle reports the drawer open`);

			// Closing through the overlay moves nothing either: the page geometry is still the baseline.
			await dialog.locator('.preview-drawer-overlay').click({ position: { x: 12, y: 12 }, timeout: 10000 });
			await drawer.waitFor({ state: 'hidden', timeout: 10000 });
			assert.equal(await dialog.count(), 1, `${label}: the overlay click dismisses the drawer, not the dialog`);
			assert.equal(await focusOnToggle(), true, `${label}: dismissing through the overlay returns focus to the toggle`);
			const closedAgain = await measurePreview(previewPage);
			const closedDrawer = await measureDrawer(previewPage);
			assert.equal(closedDrawer.overlayActive, false, `${label}: the overlay is inactive again after dismissal`);
			assert.deepEqual(closedAgain.stage, baseline.stage, `${label}: closing the drawer leaves the stage box untouched`);
			assert.deepEqual(closedAgain.frame, baseline.frame, `${label}: closing the drawer leaves the page box untouched`);
			assert.deepEqual(closedAgain.stageScroll, baseline.stageScroll, `${label}: closing the drawer leaves the stage scroll untouched`);
			assert.equal(closedAgain.zoomLabel, baseline.zoomLabel, `${label}: closing the drawer leaves the fit percentage untouched`);
			assert.deepEqual(closedAgain.canvas, baseline.canvas, `${label}: closing the drawer does not re-render the canvas`);
			await toggle.click({ timeout: 10000 });
			await drawer.waitFor({ state: 'visible', timeout: 10000 });
			assert.equal(await drawer.isVisible(), true, `${label}: the drawer reopens over the same untouched page`);

			// Repeated rotations without reopening: the drawer stays open and the page stays visible.
			const beforeFirstRotate = await previewSignature(previewPage);
			await dialog.locator('.rotate-page button').click({ timeout: 10000 });
			await waitForPreviewStable(previewPage, 30000, beforeFirstRotate);
			assert.equal(await drawer.isVisible(), true, `${label}: Rotate 90° keeps the drawer open`);
			assert.equal(await focusInDrawer(), true, `${label}: focus stays on the drawer action after Rotate 90°`);
			const rotated = await measurePreview(previewPage);
			assert.ok(
				Math.abs(rotated.frame.width / rotated.frame.height - A4_LANDSCAPE_RATIO) <= 0.05,
				`${label}: Rotate 90° turns the page to landscape behind the open drawer`,
			);
			const rotatedDrawer = await measureDrawer(previewPage);
			assert.equal(rotatedDrawer.drawerHidden, false, `${label}: the drawer is still open after rotation`);
			assert.ok(
				rotatedDrawer.visiblePageWidth >= 60,
				`${label}: the rotated page stays visible beside the open drawer (${rotatedDrawer.visiblePageWidth.toFixed(1)}px)`,
			);
			const beforeSecondRotate = await previewSignature(previewPage);
			await dialog.locator('.rotate-page button').click({ timeout: 10000 });
			await waitForPreviewStable(previewPage, 30000, beforeSecondRotate);
			assert.equal(await drawer.isVisible(), true, `${label}: a second Rotate 90° needs no reopen and keeps the drawer open`);
			const restored = await measurePreview(previewPage);
			assert.ok(
				Math.abs(restored.frame.width / restored.frame.height - A4_PORTRAIT_RATIO) <= 0.03,
				`${label}: two rotations restore the portrait page`,
			);

			// Fit page and Download PDF also keep the drawer open, with focus still on the action.
			await dialog.locator('.fit-page').click({ timeout: 10000 });
			await waitForPreviewStable(previewPage);
			assert.equal(await drawer.isVisible(), true, `${label}: Fit page keeps the drawer open`);
			assert.equal(await focusInDrawer(), true, `${label}: focus stays in the drawer after Fit page`);
			const downloadPromise = previewPage.waitForEvent('download', { timeout: 30000 });
			await dialog.locator('.preview-download button').click({ timeout: 10000 });
			const download = await downloadPromise;
			assert.match(download.suggestedFilename(), /\.pdf$/, `${label}: Download PDF still downloads the document`);
			assert.equal(await drawer.isVisible(), true, `${label}: Download PDF keeps the drawer open`);

			// Open in new tab opens the same blob and also keeps the drawer open.
			const popupPromise = previewPage.waitForEvent('popup', { timeout: 15000 }).catch(() => null);
			await dialog.locator('.open-tab a').click({ timeout: 10000 });
			const popup = await popupPromise;
			if (popup) await popup.close().catch(() => {});
			assert.equal(await drawer.isVisible(), true, `${label}: Open in new tab keeps the drawer open`);

			// Clicking inside the drawer does not dismiss it; clicking the overlay outside does, restoring focus.
			await drawer.click({ position: { x: 4, y: 4 }, timeout: 10000 });
			assert.equal(await drawer.isVisible(), true, `${label}: a click inside the drawer keeps it open`);
			await dialog.locator('.preview-drawer-overlay').click({ position: { x: 12, y: 12 }, timeout: 10000 });
			await drawer.waitFor({ state: 'hidden', timeout: 10000 });
			assert.equal(await dialog.count(), 1, `${label}: the overlay click dismisses the drawer, not the dialog`);
			assert.equal(await toggle.getAttribute('aria-expanded'), 'false', `${label}: the toggle reports the closed drawer`);
			assert.equal(await focusOnToggle(), true, `${label}: dismissing through the overlay returns focus to the toggle`);
			const dismissed = await measureDrawer(previewPage);
			assert.equal(dismissed.overlayActive, false, `${label}: the overlay is inactive again after dismissal`);

			// The toggle still closes the open drawer; Escape keeps doing the same on the next cycle.
			await toggle.click({ timeout: 10000 });
			await drawer.waitFor({ state: 'visible', timeout: 10000 });
			assert.equal(await drawer.isVisible(), true, `${label}: the drawer reopens over the same untouched page`);
			await previewPage.keyboard.press('Escape');
			await drawer.waitFor({ state: 'hidden', timeout: 10000 });
			assert.equal(await dialog.count(), 1, `${label}: Escape dismisses the drawer before the dialog`);
			assert.equal(await focusOnToggle(), true, `${label}: Escape returns focus to the toggle`);
		}
	});
});

/** The exact Spanish explanations the Studio shows when PDF Studio withholds its actions (S3). */
const COLLECTION_DISABLED_HINT =
	'PDF Studio está desactivado para esta colección. Un administrador puede activarlo en la configuración de la colección (Configuración de Colección → PDF Studio).';
const COLLECTION_UNASSIGNED_HINT =
	'Esta colección no tiene ninguna plantilla de PDF Studio asignada. Un administrador debe elegir una en la configuración de la colección (Plantilla PDF) antes de poder generar o descargar algo.';

/** The endpoint's original Spanish diagnostic for a collection without a template assignment (S2). */
function unassignedApiMessage(collection) {
	return `La colección "${collection}" no tiene ninguna plantilla de PDF Studio asignada. Un administrador debe elegir una plantilla en la configuración de la colección (Plantilla PDF) antes de poder renderizar o descargar algo.`;
}

/** The native Directus boolean control of one collection settings field (a role=checkbox button). */
function nativeCheckbox(targetPage, fieldName) {
	return targetPage.locator(`[data-field="${fieldName}"] .interface [role="checkbox"]`).first();
}

/** Clicks the native boolean checkbox and waits until it reports the wanted pressed state (S2). */
async function setNativeCheckbox(targetPage, fieldName, pressed) {
	const checkbox = nativeCheckbox(targetPage, fieldName);
	await checkbox.waitFor({ state: 'visible', timeout: 20000 });
	const wanted = pressed ? 'true' : 'false';
	if ((await checkbox.getAttribute('aria-pressed')) === wanted) return;

	await checkbox.click();
	await targetPage.waitForFunction(
		({ name, value }) => document.querySelector(`[data-field="${name}"] .interface [role="checkbox"]`)?.getAttribute('aria-pressed') === value,
		{ name: fieldName, value: wanted },
		{ timeout: 5000 },
	);
}

/** Opens the native Directus field label menu through the field label and returns its items (S1). */
async function openFieldMenu(targetPage, fieldName) {
	const label = targetPage.locator(`[data-field="${fieldName}"] button.field-name`);
	await label.waitFor({ state: 'visible', timeout: 20000 });
	await label.click();
	const items = targetPage.locator('.v-menu-popper.active .v-list-item');
	await items.first().waitFor({ state: 'visible', timeout: 10000 });

	return items;
}

const RAW_EDIT_ITEM = /Editar valor raw|Edit Raw Value/i;
const COPY_ITEM = /Copiar valor raw|Copy Raw Value|Copy Value/i;
const PASTE_ITEM = /Pegar valor raw|Paste Raw Value|Paste Value/i;
const RAW_CONFIRM = /Completado|Done|Complete/i;

test('S2: directus_collections.pdf_studio_enabled defaults to boolean false and a collection without it stays off', async () => {
	const field = await api.get('/fields/directus_collections/pdf_studio_enabled');
	assert.equal(field?.data?.field, 'pdf_studio_enabled', 'S2: the enabled toggle is a field of directus_collections');
	assert.equal(field?.data?.type, 'boolean', 'S2: the enabled toggle is a boolean field');
	assert.equal(
		String(field?.data?.schema?.default_value).toLowerCase(),
		'false',
		'S2: the enabled toggle defaults to false for collections without an explicit value',
	);

	const original = await getCollectionEnabled(api, 'pdf_themes');
	const changed = original === true;
	if (changed) await setCollectionEnabled(api, 'pdf_themes', false);

	try {
		await page.goto(`${E2E_URL}/admin/settings/data-model/pdf_themes`);
		await ensureStudioReady(page);
		const checkbox = nativeCheckbox(page, 'pdf_studio_enabled');
		const selectorInput = page.locator('[data-field="pdf_studio_template"] .v-select input').first();
		await checkbox.waitFor({ state: 'visible', timeout: 20000 });
		await selectorInput.waitFor({ state: 'attached', timeout: 20000 });

		assert.equal(await checkbox.getAttribute('aria-pressed'), 'false', 'S2: PDF Studio renders off without an administrator enabling it');
		assert.equal(await selectorInput.isDisabled(), true, 'S2: the template selector is disabled while PDF Studio is off');
	} finally {
		if (changed) await setCollectionEnabled(api, 'pdf_themes', true);
	}
});

test('S1: the native PDF Template label menu copies the raw id, pastes another template and edits the raw id back', async () => {
	await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
	await setCollectionEnabled(api, 'pdf_audit_records', true);
	await page.goto(`${E2E_URL}/admin/settings/data-model/pdf_audit_records`);
	await ensureStudioReady(page);

	const field = page.locator('[data-field="pdf_studio_template"]');
	await field.waitFor({ state: 'visible', timeout: 20000 });
	const label = field.locator('button.field-name');
	await label.waitFor({ state: 'visible', timeout: 20000 });
	assert.equal((await label.innerText()).trim(), 'Plantilla PDF', 'S1: the template field shows the native Directus label');
	await page.waitForFunction(
		(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
		previewTemplates.short.name,
		{ timeout: 10000 },
	);

	const menuItems = await openFieldMenu(page, 'pdf_studio_template');
	const menuTexts = (await menuItems.allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim());
	assert.ok(menuTexts.some((text) => RAW_EDIT_ITEM.test(text)), `S1: the native field menu offers Edit Raw Value (${JSON.stringify(menuTexts)})`);
	assert.ok(menuTexts.some((text) => COPY_ITEM.test(text)), `S1: the native field menu offers Copy Raw Value (${JSON.stringify(menuTexts)})`);
	assert.ok(menuTexts.some((text) => PASTE_ITEM.test(text)), `S1: the native field menu offers Paste Raw Value (${JSON.stringify(menuTexts)})`);

	// Copy puts the raw template id on the clipboard, not the display name.
	await page.evaluate(() => navigator.clipboard.writeText(''));
	await menuItems.filter({ hasText: COPY_ITEM }).first().click({ timeout: 5000 });
	await page.waitForFunction(
		(id) => navigator.clipboard.readText().then((text) => text.trim() === id),
		String(previewTemplates.short.id),
		{ timeout: 5000 },
	);
	assert.equal(
		(await page.evaluate(() => navigator.clipboard.readText())).trim(),
		String(previewTemplates.short.id),
		'S1: Copy Raw Value puts the raw template id on the clipboard',
	);

	// Paste applies the raw id on the clipboard and selects that template by name.
	await page.evaluate((value) => navigator.clipboard.writeText(value), String(previewTemplates.pages.id));
	const pasteItems = await openFieldMenu(page, 'pdf_studio_template');
	await pasteItems.filter({ hasText: PASTE_ITEM }).first().click({ timeout: 5000 });
	await page.waitForFunction(
		(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
		previewTemplates.pages.name,
		{ timeout: 10000 },
	);
	assert.equal(
		await field.locator('.v-select input').first().inputValue(),
		previewTemplates.pages.name,
		'S1: Paste Raw Value selects the template whose raw id was on the clipboard',
	);

	// The raw editor opens in the native dialog; editing the id and confirming selects that template.
	const rawItems = await openFieldMenu(page, 'pdf_studio_template');
	await rawItems.filter({ hasText: RAW_EDIT_ITEM }).first().click({ timeout: 5000 });
	const rawCard = page.locator('#dialog-outlet .v-card').filter({ hasText: RAW_EDIT_ITEM }).first();
	await rawCard.waitFor({ state: 'visible', timeout: 10000 });
	const editor = rawCard.locator('.system-raw-editor .CodeMirror').first();
	assert.equal(
		await editor.evaluate((element) => element.CodeMirror?.getValue?.() ?? null),
		String(previewTemplates.pages.id),
		'S1: the raw editor shows the raw template id',
	);
	await rawCard.locator('.CodeMirror-lines').first().click();
	await page.keyboard.press('Control+A');
	await page.keyboard.type(String(previewTemplates.short.id));
	await rawCard.locator('.v-card-actions button').filter({ hasText: RAW_CONFIRM }).first().click({ timeout: 5000 });
	await rawCard.waitFor({ state: 'hidden', timeout: 10000 });
	await page.waitForFunction(
		(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
		previewTemplates.short.name,
		{ timeout: 10000 },
	);
	assert.equal(
		await field.locator('.v-select input').first().inputValue(),
		previewTemplates.short.name,
		'S1: confirming the edited raw id selects that template by name',
	);
});

test('S2: PDF Studio off disables the template selector without clearing the assignment, and native Guardar persists the toggle across reloads', async () => {
	await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
	await setCollectionEnabled(api, 'pdf_audit_records', false);

	try {
		await page.goto(`${E2E_URL}/admin/settings/data-model/pdf_audit_records`);
		await ensureStudioReady(page);
		const enabledCheckbox = nativeCheckbox(page, 'pdf_studio_enabled');
		const selectorInput = page.locator('[data-field="pdf_studio_template"] .v-select input').first();
		const waitForAssignedName = () =>
			page.waitForFunction(
				(name) => document.querySelector('[data-field="pdf_studio_template"] .v-select input')?.value === name,
				previewTemplates.short.name,
				{ timeout: 10000 },
			);
		const saveOnce = async () => {
			const requestPromise = page.waitForRequest((request) => request.method() === 'PATCH' && request.url().includes('/collections/pdf_audit_records'));
			const responsePromise = page.waitForResponse(
				(response) => response.request().method() === 'PATCH' && response.url().includes('/collections/pdf_audit_records'),
			);
			await page.getByRole('button', { name: /^(Guardar|Save)$/ }).first().click();
			const body = (await requestPromise).postDataJSON();
			assert.ok((await responsePromise).ok(), 'S2: native Guardar persists the collection metadata');

			return body;
		};

		await enabledCheckbox.waitFor({ state: 'visible', timeout: 20000 });
		await waitForAssignedName();

		assert.equal(await enabledCheckbox.getAttribute('aria-pressed'), 'false', 'S2: a collection saved off renders the toggle off');
		assert.equal(await getCollectionTemplate(api, 'pdf_audit_records'), previewTemplates.short.id, 'S2: being off keeps the saved assignment');
		assert.equal(await selectorInput.inputValue(), previewTemplates.short.name, 'S2: the disabled selector still shows the preserved assignment');
		assert.equal(await selectorInput.isDisabled(), true, 'S2: the selector is disabled while PDF Studio is off');
		await page.locator('[data-field="pdf_studio_template"] .v-select .input').first().click({ force: true, timeout: 2000 }).catch(() => {});
		assert.equal(await page.locator('.v-menu-popper.active').count(), 0, 'S2: the disabled selector opens no template menu');

		await setNativeCheckbox(page, 'pdf_studio_enabled', true);
		assert.equal(await enabledCheckbox.getAttribute('aria-pressed'), 'true', 'S2: the native checkbox turns on');

		const enabledPatch = await saveOnce();
		assert.equal(enabledPatch?.meta?.pdf_studio_enabled, true, 'S2: native Guardar sends the enabled toggle');
		assert.equal(await getCollectionEnabled(api, 'pdf_audit_records'), true, 'S2: the toggle is saved on the collection');
		assert.equal(await getCollectionTemplate(api, 'pdf_audit_records'), previewTemplates.short.id, 'S2: enabling keeps the preserved assignment');

		await page.reload();
		await ensureStudioReady(page);
		await enabledCheckbox.waitFor({ state: 'visible', timeout: 20000 });
		// The checkbox can render its default before the collection form has loaded.
		await waitForAssignedName();
		assert.equal(await enabledCheckbox.getAttribute('aria-pressed'), 'true', 'S2: reload keeps PDF Studio enabled');
		assert.equal(await selectorInput.isDisabled(), false, 'S2: the selector is enabled once PDF Studio is on');
		await page.locator('[data-field="pdf_studio_template"] .v-select .input').first().click();
		await page.locator('.v-menu-popper.active .v-menu-content').first().waitFor({ state: 'visible', timeout: 10000 });
		await page.keyboard.press('Escape');
		await page.locator('.v-menu-popper.active').first().waitFor({ state: 'hidden', timeout: 5000 });

		await setNativeCheckbox(page, 'pdf_studio_enabled', false);
		const disabledPatch = await saveOnce();
		assert.equal(disabledPatch?.meta?.pdf_studio_enabled, false, 'S2: native Guardar sends the disabled toggle');
		assert.equal(await getCollectionEnabled(api, 'pdf_audit_records'), false, 'S2: the off toggle is saved on the collection');
		assert.equal(await getCollectionTemplate(api, 'pdf_audit_records'), previewTemplates.short.id, 'S2: turning it off does not clear the assignment');

		await page.reload();
		await ensureStudioReady(page);
		await enabledCheckbox.waitFor({ state: 'visible', timeout: 20000 });
		await waitForAssignedName();
		assert.equal(await enabledCheckbox.getAttribute('aria-pressed'), 'false', 'S2: reload keeps PDF Studio off');
		assert.equal(await selectorInput.isDisabled(), true, 'S2: the selector is disabled again after reload');
		assert.equal(await selectorInput.inputValue(), previewTemplates.short.name, 'S2: reload still shows the preserved assignment');
	} finally {
		await setCollectionEnabled(api, 'pdf_audit_records', true);
		await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
	}
});

test('S3: PDF Studio off disables preview, download, merge and ZIP in the Studio UI with the localized explanation', async () => {
	const tracked = trackAppRequests(page);

	try {
		await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
		await setCollectionEnabled(api, 'pdf_audit_records', false);
		await page.goto(`${E2E_URL}/admin/content/pdf_audit_records/1`);
		await ensureStudioReady(page);
		const actions = page.locator('[data-field="pdf_actions"] .actions');
		const previewButton = actions.locator('.action-preview button').first();
		const downloadButton = actions.locator('.action-download button').first();
		await previewButton.waitFor({ state: 'attached', timeout: 20000 });
		await page.waitForFunction(
			() => document.querySelector('[data-field="pdf_actions"] .actions .action-preview button')?.disabled === true,
			null,
			{ timeout: 20000 },
		);

		assert.equal(await previewButton.isDisabled(), true, 'S3: Preview is disabled while PDF Studio is off');
		assert.equal(await downloadButton.isDisabled(), true, 'S3: Download PDF is disabled while PDF Studio is off');
		const actionHint = actions.locator('p.hint[role="status"]').first();
		await actionHint.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(
			(await actionHint.innerText()).trim(),
			COLLECTION_DISABLED_HINT,
			'S3: the item actions show the exact localized disabled explanation',
		);
		assert.equal(await page.locator('dialog.preview-dialog[open]').count(), 0, 'S3: no preview dialog opens while PDF Studio is off');

		await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.a);
		await setCollectionEnabled(api, 'pdf_templates', false);
		await openTemplateCollection();
		await selectRows(e2eTemplates.selected);
		await openSidebar();
		const sidebar = page.locator('.pdf-collection-sidebar');
		await page.waitForFunction(
			() => {
				const buttons = [...document.querySelectorAll('.pdf-collection-sidebar button')];
				const merge = buttons.find((button) => /Combinar y descargar PDF/.test(button.textContent ?? ''));

				return Boolean(merge?.disabled);
			},
			null,
			{ timeout: 20000 },
		);
		assert.equal(await sidebar.getByRole('button', { name: 'Combinar y descargar PDF', exact: true }).isDisabled(), true, 'S3: merge is disabled while PDF Studio is off');
		assert.equal(await sidebar.getByRole('button', { name: 'Descargar ZIP', exact: true }).isDisabled(), true, 'S3: ZIP is disabled while PDF Studio is off');
		const sidebarHint = sidebar.locator('p.pdf-hint[role="status"]').first();
		await sidebarHint.waitFor({ state: 'visible', timeout: 10000 });
		assert.equal(
			(await sidebarHint.innerText()).trim(),
			COLLECTION_DISABLED_HINT,
			'S3: the collection sidebar shows the exact localized disabled explanation',
		);

		assert.equal(tracked.endpoints.length, 0, 'S3: disabled item and batch actions send no PDF Studio request');
		tracked.assertNoMetadataWrites();
	} finally {
		tracked.stop();
		await setCollectionEnabled(api, 'pdf_audit_records', true);
		await setCollectionEnabled(api, 'pdf_templates', true);
	}
});

test('S3: keeping PDF Studio off changes only the Studio UI; the preview, PDF, merged and ZIP endpoints still answer', async () => {
	const previousTemplates = {
		pdf_audit_records: await getCollectionTemplate(api, 'pdf_audit_records'),
		pdf_templates: await getCollectionTemplate(api, 'pdf_templates'),
	};

	try {
		await setCollectionTemplate(api, 'pdf_audit_records', previewTemplates.short.id);
		await setCollectionEnabled(api, 'pdf_audit_records', false);
		await setCollectionTemplate(api, 'pdf_templates', e2eTemplates.a);
		await setCollectionEnabled(api, 'pdf_templates', false);

		const preview = await endpointGet('/pdf-studio/preview/pdf_audit_records/1');
		assert.equal(preview.status, 200, 'S3: preview still answers 200 while the UI toggle is off');
		assert.match(preview.contentType, /text\/html/i, 'S3: preview still answers HTML while off');
		assert.ok(preview.text.includes(previewTemplates.short.marker), 'S3: preview still renders the assigned template while off');

		const pdf = await endpointGet('/pdf-studio/document/pdf_audit_records/1');
		assert.equal(pdf.status, 200, 'S3: the single-record PDF endpoint still answers 200 while off');
		assert.match(pdf.contentType, /application\/pdf/i, 'S3: the single-record endpoint still answers a PDF while off');
		assert.equal(pdf.text.slice(0, 5), '%PDF-', 'S3: the single-record endpoint still returns PDF bytes while off');

		const ids = `${e2eTemplates.a},${e2eTemplates.b}`;
		const merged = await endpointGet(`/pdf-studio/document/pdf_templates?id=${ids}&output=merged`);
		assert.equal(merged.status, 200, 'S3: merged downloads still answer 200 while off');
		assert.match(merged.contentType, /application\/pdf/i, 'S3: merged downloads still answer a PDF while off');
		assert.equal(merged.text.slice(0, 5), '%PDF-', 'S3: merged downloads still return PDF bytes while off');

		const zip = await endpointGet(`/pdf-studio/document/pdf_templates?id=${ids}&output=zip`);
		assert.equal(zip.status, 200, 'S3: ZIP downloads still answer 200 while off');
		assert.match(zip.contentType, /application\/zip/i, 'S3: ZIP downloads still answer a ZIP while off');
		assert.equal(zip.text.slice(0, 2), 'PK', 'S3: ZIP downloads still return ZIP bytes while off');
	} finally {
		await setCollectionEnabled(api, 'pdf_audit_records', true);
		await setCollectionEnabled(api, 'pdf_templates', true);
		await setCollectionTemplate(api, 'pdf_audit_records', previousTemplates.pdf_audit_records);
		await setCollectionTemplate(api, 'pdf_templates', previousTemplates.pdf_templates);
	}
});
