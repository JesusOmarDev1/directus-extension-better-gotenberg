import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { canOpenInTab, clampPage, computePreviewScale, endpointUrl, isReadyForRecordActions, ItemActionError, nextRotation, normalizeRotation, notifyToast, PREVIEW_FIT_MARGIN_PX, previewPageFromScroll, previewShortcut, previewStageBox, releasePageCanvas, previewZoomPercent, requestItemDocument, stepPreviewZoom, suggestedFilename, versionMismatchAdvisory } from '../../src/interface/actions.ts';
import { parseSelection } from '../../src/endpoint/handler.ts';
import { isPartName } from '../../src/shared/validation.ts';
import { collectionDocumentUrl, requestCollectionDocument } from '../../src/layout/actions.ts';
import { pdfBytes } from '../generate/support.js';

test('S2: record actions are ready for saved records regardless of edit permission, but not for unsaved items', () => {
	assert.equal(isReadyForRecordActions('invoices', 42), true);
	assert.equal(isReadyForRecordActions('invoices', '+'), false);
	assert.equal(isReadyForRecordActions('invoices', null), false);
	assert.equal(isReadyForRecordActions('', 42), false);
});

test('S42: a toast shows its message text immediately and tolerates a missing host store', () => {
	const added = [];
	const stores = { useNotificationsStore: () => ({ add: (notification) => added.push(notification) }) };

	notifyToast(stores, 'PDF Studio', 'Generando PDF…', 'warning');
	notifyToast(stores, 'PDF Studio', 'qa-2-documents.pdf', 'success');
	notifyToast(stores, 'PDF Studio', 'No se pudo descargar.', 'error');

	assert.deepEqual(added, [
		{ title: 'PDF Studio', text: 'Generando PDF…', type: 'warning', alwaysShowText: true },
		{ title: 'PDF Studio', text: 'qa-2-documents.pdf', type: 'success', alwaysShowText: true },
		{ title: 'PDF Studio', text: 'No se pudo descargar.', type: 'error', alwaysShowText: true },
	]);

	assert.doesNotThrow(() => notifyToast(undefined, 'PDF Studio', 'x', 'success'));
	assert.doesNotThrow(() => notifyToast({ useNotificationsStore: () => { throw new Error('no injection'); } }, 'PDF Studio', 'x', 'success'));
});

test('S3: the item request sends no template query and never lists templates', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return { data: new Blob(['%PDF']), headers: { 'content-disposition': 'attachment; filename="invoice.pdf"' } };
	} };

	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', locale: 'es-MX' });

	assert.equal(calls.length, 1, 'only the document endpoint is requested');
	assert.equal(calls[0].url, '/pdf-studio/document/orders/42');
	assert.equal(calls[0].url.includes('template='), false, 'no template query is sent');
	assert.equal(calls[0].config.responseType, 'blob');
	assert.equal(calls[0].config.headers['Directus-Locale'], 'es-MX');
	assert.equal(result.response.data.size, 4);
});

test('S2: endpoint URLs preserve the Directus API base path and encode every segment', () => {
	assert.equal(endpointUrl('/directus', 'preview', 'sales orders', 'a/b'), '/directus/pdf-studio/preview/sales%20orders/a%2Fb');
	assert.equal(endpointUrl('', 'document', 'orders', 'one'), '/pdf-studio/document/orders/one');
	assert.doesNotMatch(endpointUrl('', 'document', 'orders', 'one'), /template=/);
});

test('S2/S51: the unused browser HTML wrapper is gone while the server preview route stays addressable', async () => {
	const actions = await import('../../src/interface/actions.ts');

	assert.equal('safePreviewDocument' in actions, false, 'the browser HTML wrapper is removed');
	assert.equal(
		endpointUrl('', 'preview', 'orders', '42'),
		'/pdf-studio/preview/orders/42',
		'the server HTML preview route stays addressable',
	);
});

test('S2: attachment names are decoded safely with a stable fallback', () => {
	assert.equal(suggestedFilename('attachment; filename="invoice.pdf"'), 'invoice.pdf');
	assert.equal(suggestedFilename("attachment; filename=plain.pdf; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf"), 'résumé.pdf');
	assert.equal(suggestedFilename('attachment; filename="../secret.pdf"'), 'document.pdf');
	assert.equal(suggestedFilename(null), 'document.pdf');
});

test('S3: the item preview request goes straight to the preview endpoint with the resolved locale', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return { data: '<html><head></head><body>preview</body></html>' };
	} };

	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview' });

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/pdf-studio/preview/orders/42');
	assert.equal(calls[0].config.responseType, 'text');
	assert.equal(calls[0].config.headers['Directus-Locale'], 'en-US');
	assert.equal(result.response.data, '<html><head></head><body>preview</body></html>');
});

test('S3: the document request keeps the attachment filename and sends no template query', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return { data: new Blob(['%PDF']), headers: { 'content-disposition': "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf" } };
	} };

	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download' });

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/pdf-studio/document/orders/42');
	assert.equal(calls[0].config.responseType, 'blob');
	assert.equal(suggestedFilename(result.response?.headers?.['content-disposition'] ?? null), 'résumé.pdf');
});

test('S22: interface endpoint requests send Directus-Locale from the resolved UI locale', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return { data: new Blob(['%PDF']) };
	} };

	await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', locale: 'es-MX' });
	await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download' });

	assert.equal(calls.length, 2);
	assert.equal(calls[0].config.headers['Directus-Locale'], 'es-MX');
	assert.equal(calls[1].config.headers['Directus-Locale'], 'en-US');
});

test('S3: an unsaved item is rejected before any request', async () => {
	const calls = [];
	const api = { async get(url) { calls.push(url); return { data: new Blob(['%PDF']) }; } };

	await assert.rejects(
		() => requestItemDocument(api, { collection: 'orders', id: '+', action: 'download' }),
		(error) => error instanceof ItemActionError && error.reason === 'unsaved',
	);
	await assert.rejects(
		() => requestItemDocument(api, { collection: 'orders', id: '', action: 'download' }),
		(error) => error instanceof ItemActionError && error.reason === 'unsaved',
	);
	assert.deepEqual(calls, []);
});

test('S15: a 404 document/preview failure offers a hard refresh instead of blaming the server', async () => {
	const notFound = Object.assign(new Error('Request failed with status code 404'), {
		response: { status: 404, data: { errors: [{ message: 'Route not found', extensions: { code: 'NOT_FOUND' } }] } },
	});
	const api = {
		async get() {
			throw notFound;
		},
	};

	await assert.rejects(
		() => requestItemDocument(api, { collection: 'orders', id: '42', action: 'download' }),
		(error) => error instanceof ItemActionError && error.reason === 'action-failed' && error.status === 404 && error.serverMessage === 'Route not found',
	);

	const advisory = versionMismatchAdvisory(404);
	assert.match(advisory, /hard.refresh/i);
	assert.match(advisory, /try again/i);
	assert.doesNotMatch(advisory, /server|endpoint|administrator|permission|broken/i);
	assert.equal(versionMismatchAdvisory(500), null);
	assert.equal(versionMismatchAdvisory(403), null);
	assert.equal(versionMismatchAdvisory(null), null);
	assert.equal(versionMismatchAdvisory(undefined), null);
});

test('S22: item failures keep the endpoint localized message from object, string and Blob bodies and null for network errors', async () => {
	const cases = [
		{
			label: 'object',
			thrown: { response: { status: 413, data: { errors: [{ message: 'Demasiados registros.', extensions: { code: 'PDF_STUDIO_BATCH_TOO_LARGE' } }] } } },
			message: 'Demasiados registros.',
			status: 413,
		},
		{
			label: 'string',
			thrown: { response: { status: 403, data: JSON.stringify({ errors: [{ message: 'Plantilla no legible.', extensions: { code: 'PDF_STUDIO_RECORD_UNREADABLE' } }] }) } },
			message: 'Plantilla no legible.',
			status: 403,
		},
		{
			label: 'Blob',
			thrown: { response: { status: 404, data: new Blob([JSON.stringify({ errors: [{ message: 'Ruta no encontrada.', extensions: { code: 'NOT_FOUND' } }] })]) } },
			message: 'Ruta no encontrada.',
			status: 404,
		},
	];

	for (const { label, thrown, message, status } of cases) {
		const api = {
			async get() {
				throw thrown;
			},
		};

		await assert.rejects(
			() => requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', locale: 'es-MX' }),
			(error) => error instanceof ItemActionError
				&& error.reason === 'action-failed'
				&& error.status === status
				&& error.serverMessage === message,
			label,
		);
	}

	const network = {
		async get() {
			throw new Error('Network Error');
		},
	};

	await assert.rejects(
		() => requestItemDocument(network, { collection: 'orders', id: '42', action: 'download' }),
		(error) => error instanceof ItemActionError && error.reason === 'action-failed' && error.status === null && error.serverMessage === null,
	);
});

test('S3: the interface declares no field options and the item component has no template choice or field write', async () => {
	const indexSource = await readFile(new URL('../../src/interface/index.ts', import.meta.url), 'utf8');
	const componentSource = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
	const actionsSource = await readFile(new URL('../../src/interface/actions.ts', import.meta.url), 'utf8');

	assert.match(indexSource, /options:\s*\[\s*\]/, 'the SDK requires an options field, declared empty');
	assert.doesNotMatch(indexSource, /default_template/);
	assert.doesNotMatch(indexSource, /linked_file_field|regenerate/i);
	assert.doesNotMatch(componentSource, /default_template|template_label|choose_template|templateOptionLabel|<select|rememberTemplate|persistDefaultTemplate/);
	assert.doesNotMatch(componentSource, /\bpatch\b/i, 'the item interface never writes field configuration');
	assert.match(componentSource, /Directus-Locale|requestItemDocument/);
	assert.doesNotMatch(componentSource, /regenerate|linkedFile|linkedLabel|pdfUrl/i);
	assert.doesNotMatch(actionsSource, /default_template|persistDefaultTemplate|fieldOptionsPatch|chooseTemplate|selectedTemplateId|fetchTemplatesForCollection|fetchAllTemplatePages|templateOptionLabel/);
	assert.doesNotMatch(actionsSource, /regenerate|linkedFile|linked_file_field|canRegenerate/i);
});

test('S3: the item component keeps toast and diagnostic surfacing for the server message', async () => {
	const componentSource = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(componentSource, /notifyToast\(stores, 'PDF Studio', error\.value, 'error'\)/);
	assert.match(componentSource, /cause\.serverMessage/);
	assert.match(componentSource, /interface\.refresh_advisory/);
	assert.match(componentSource, /role="alert"/);
});

test('S47: interface metadata uses the bundle translation catalog for both locales', async () => {
	const indexSource = await readFile(new URL('../../src/interface/index.ts', import.meta.url), 'utf8');
	const { t } = await import('../../src/shared/i18n/index.ts');
	const keys = [...new Set([...indexSource.matchAll(/interface\.metadata\.[a-z_]+/g)].map((match) => match[0]))];

	assert.equal(keys.length, 2, 'interface name and description use two catalog keys');

	for (const key of keys) {
		const english = t('en-US', key);
		const spanish = t('es-MX', key);

		assert.ok(english.trim() !== '', `${key} has English copy`);
		assert.ok(spanish.trim() !== '', `${key} has Spanish copy`);
		assert.notEqual(english, spanish, `${key} is localized`);
	}
});

test('S17: preview dialog exposes a translated open-in-new-tab link and the interface uses catalog copy', async () => {
	const source = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(source, /interface\.open_new_tab/);
	assert.match(source, /<v-button\s+v-if="openableInTab"\s+class="open-tab"/, 'v-button with href opens a new tab by default');
	assert.match(source, /:href="previewUrl"/);
	assert.match(source, /previewUrl/);
	assert.match(source, /resolveLocale/);
	assert.match(source, /document\.documentElement\.lang/);
	assert.match(source, /interface\.preview/);
	assert.match(source, /interface\.download/);
});

test('S51: page navigation clamps to the loaded page count and keeps the current page valid', () => {
	assert.equal(clampPage(0, 5), 1);
	assert.equal(clampPage(1, 5), 1);
	assert.equal(clampPage(3, 5), 3);
	assert.equal(clampPage(9, 5), 5);
	assert.equal(clampPage(-2, 5), 1);
	assert.equal(clampPage(2.8, 5), 2);
	assert.equal(clampPage(1, 0), 1);
	assert.equal(clampPage(7, 1), 1);
});

test('S51: rotation cycles through the four right angles and normalizes any degree input', () => {
	assert.equal(normalizeRotation(0), 0);
	assert.equal(normalizeRotation(90), 90);
	assert.equal(normalizeRotation(180), 180);
	assert.equal(normalizeRotation(270), 270);
	assert.equal(normalizeRotation(360), 0);
	assert.equal(normalizeRotation(450), 90);
	assert.equal(normalizeRotation(-90), 270);
	assert.equal(nextRotation(0), 90);
	assert.equal(nextRotation(90), 180);
	assert.equal(nextRotation(180), 270);
	assert.equal(nextRotation(270), 0);
	assert.equal(nextRotation(315), 90);
});

test('S51: preview scale fits the page or the width and multiplies by the zoom level', () => {
	const page = { pageWidth: 800, pageHeight: 1200, stageWidth: 1000, stageHeight: 700 };
	const fitPage = computePreviewScale({ ...page, fitMode: 'page', zoom: 1 });
	const fitWidth = computePreviewScale({ ...page, fitMode: 'width', zoom: 1 });

	assert.ok(Math.abs(fitPage - (700 - PREVIEW_FIT_MARGIN_PX) / 1200) < 1e-9, 'height limits the page fit');
	assert.ok(Math.abs(fitWidth - (1000 - PREVIEW_FIT_MARGIN_PX) / 800) < 1e-9, 'width fit ignores the stage height');
	assert.ok(Math.abs(computePreviewScale({ ...page, fitMode: 'page', zoom: 2 }) - fitPage * 2) < 1e-9, 'zoom multiplies the fit scale');
	assert.ok(Math.abs(computePreviewScale({ ...page, fitMode: 'width', zoom: 0.5 }) - fitWidth * 0.5) < 1e-9);

	const wide = { pageWidth: 1400, pageHeight: 600, stageWidth: 900, stageHeight: 900, zoom: 1 };
	assert.ok(Math.abs(computePreviewScale({ ...wide, fitMode: 'page' }) - (900 - PREVIEW_FIT_MARGIN_PX) / 1400) < 1e-9, 'width limits a wide page');

	assert.equal(computePreviewScale({ ...page, pageWidth: 0, fitMode: 'page', zoom: 1 }), 0);
	assert.equal(computePreviewScale({ ...page, stageHeight: 0, fitMode: 'page', zoom: 1 }), 0);
	assert.equal(computePreviewScale({ ...page, fitMode: 'page', zoom: 0 }), 0);
});

test('S9/S51: fit-to-page leaves room for the pages dock reserve so one page never needs a scrollbar', () => {
	const box = previewStageBox({
		clientWidth: 1731,
		clientHeight: 915,
		paddingLeft: 24,
		paddingRight: 24,
		paddingTop: 24,
		paddingBottom: 24,
		pagesPaddingBottom: 72,
	});

	assert.deepEqual(box, { width: 1683, height: 795 }, 'the stage box removes padding and the dock reserve');
	const scale = computePreviewScale({
		fitMode: 'page',
		pageWidth: 595 * 96 / 72,
		pageHeight: 842 * 96 / 72,
		stageWidth: box.width,
		stageHeight: box.height,
		zoom: 1,
	});
	const sheetHeight = 842 * 96 / 72 * scale;
	assert.ok(sheetHeight <= box.height, 'the fitted sheet fits the available height');
	assert.ok(sheetHeight + 72 <= 915 - 48, 'the sheet plus the pages bottom padding stays inside the stage content box');
});

test('S51: the zoom label is the effective page scale as a whole percentage and never below 1%', () => {
	assert.equal(previewZoomPercent(0.363), 36);
	assert.equal(previewZoomPercent(1), 100);
	assert.equal(previewZoomPercent(1.756), 176);
	assert.equal(previewZoomPercent(0), 1);
	assert.equal(previewZoomPercent(Number.NaN), 1);
});

test('S51: zoom steps stay within the 0.5x to 4x range', () => {
	assert.equal(stepPreviewZoom(1, 1), 1.25);
	assert.equal(stepPreviewZoom(1, -1), 0.8);
	assert.equal(stepPreviewZoom(4, 1), 4);
	assert.equal(stepPreviewZoom(0.5, -1), 0.5);
	assert.equal(stepPreviewZoom(3.9, 1), 4);
	assert.equal(stepPreviewZoom(0.55, -1), 0.5);
});

test('S51: the item preview renders one canvas and a selectable text layer through the local PDF renderer', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /import\(\s*'\.\/pdf-renderer\.ts'\s*\)/, 'the engine module is loaded lazily with a dynamic import');
	assert.match(component, /\bopenPdf\b/, 'the engine opens the PDF blob');
	assert.match(component, /<canvas\b/, 'one canvas renders the page');
	assert.match(component, /class="textLayer"/, 'the selectable text layer overlays the canvas');
	assert.doesNotMatch(component, /<iframe/i, 'the HTML frame is gone');
	assert.doesNotMatch(component, /srcdoc/i, 'the HTML preview document is not embedded');
	assert.match(component, /\.destroy\(\)/, 'the renderer is destroyed');
});

test('S4: the current page follows the scroll position, counting the pages whose top passed a third of the stage', () => {
	assert.equal(previewPageFromScroll({ pageTops: [], scrollTop: 0, viewportHeight: 900 }), 1, 'no pages stays on page 1');
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000, 2000], scrollTop: 0, viewportHeight: 900 }), 1);
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000, 2000], scrollTop: 800, viewportHeight: 900 }), 2);
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000, 2000], scrollTop: 1400, viewportHeight: 900 }), 2);
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000, 2000], scrollTop: 1800, viewportHeight: 900 }), 3);
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000, 2000], scrollTop: 99999, viewportHeight: 900 }), 3, 'never past the last page');
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000, 2000], scrollTop: -400, viewportHeight: 900 }), 1, 'overscroll stays on page 1');
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000], scrollTop: 0, viewportHeight: 0 }), 1, 'a zero-height stage keeps the first page');
	assert.equal(previewPageFromScroll({ pageTops: [0, 1000], scrollTop: 500, viewportHeight: 0 }), 1);
});

test('S5: preview shortcuts map arrows, zoom keys and Escape and leave modified shortcuts to the browser', () => {
	assert.equal(previewShortcut({ key: 'ArrowLeft' }), 'prev');
	assert.equal(previewShortcut({ key: 'ArrowRight' }), 'next');
	assert.equal(previewShortcut({ key: '+' }), 'zoom_in');
	assert.equal(previewShortcut({ key: '=' }), 'zoom_in');
	assert.equal(previewShortcut({ key: '-' }), 'zoom_out');
	assert.equal(previewShortcut({ key: 'Escape' }), 'escape');

	for (const key of ['ArrowLeft', 'ArrowRight', '+', '=', '-', 'Escape']) {
		assert.equal(previewShortcut({ key, ctrlKey: true }), null, `Ctrl+${key} belongs to the browser`);
		assert.equal(previewShortcut({ key, metaKey: true }), null, `Meta+${key} belongs to the browser`);
		assert.equal(previewShortcut({ key, altKey: true }), null, `Alt+${key} belongs to the browser`);
	}

	for (const key of ['Enter', 'a', '1', 'PageDown', '']) {
		assert.equal(previewShortcut({ key }), null, `${key} is not a preview shortcut`);
	}
});

test('S4: every page renders as its own sheet with its own selectable text layer, filled lazily', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /v-for="page in pages"/, 'one sheet per page');
	assert.match(component, /class="preview-sheet-frame"/, 'each sheet keeps the pinned sheet frame hook');
	assert.match(component, /IntersectionObserver/, 'pages and thumbnails render as they approach the viewport');
	assert.match(component, /aria-current/, 'the rail marks the current page');
	assert.match(component, /@click="goToPage\(page\)"/, 'clicking a thumbnail scrolls to its page');
});

test('S5: the dock carries page navigation, zoom and a Page|Width fit control with aria-pressed', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /class="fit-button fit-page zoom-fit"\s+value="page"\s+:model-value="fitMode"/, 'Page fit exposes its pressed state');
	assert.match(component, /class="fit-button fit-width"\s+value="width"\s+:model-value="fitMode"/, 'Width fit exposes its pressed state');
	assert.match(component, /setFitMode\('page'\)/);
	assert.match(component, /setFitMode\('width'\)/);
	assert.doesNotMatch(component, /class="dock-fit"[^>]*\s:hidden=/, 'the fit control is shown on every screen size (S11)');
	assert.match(component, /handleDialogKeydown/, 'the dialog maps the preview shortcuts');
	assert.match(component, /previewShortcut/, 'the dialog uses the tested shortcut map');
});

test('S6: the dialog opens with a skeleton and retries a failed preview from inside it', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /preview-skeleton/, 'the loading state shows a skeleton');
	assert.match(component, /interface\.preview_generating/, 'the loading state shows the generating message');
	assert.match(component, /@click="retryPreview"/, 'the error card offers Retry inside the dialog');
	assert.match(component, /interface\.retry/);
	assert.match(component, /:disabled="!previewUrl \|\| !actionsAvailable"/, 'Download stays usable whenever a PDF blob exists');
	assert.match(component, /function retryPreview\(\): void \{[\s\S]*?run\('preview'\)/, 'Retry requests the document again');

	// The dialog opens before the document response arrives, so S6's skeleton is observable.
	const runAt = component.indexOf('async function run(');
	const openAt = component.indexOf('await startPreview(', runAt);
	const requestAt = component.indexOf('await requestItemDocument(', runAt);
	assert.ok(runAt > 0, 'the run entry exists');
	assert.ok(openAt > runAt, 'the preview dialog is opened from the preview run');
	assert.ok(requestAt > openAt, 'the dialog opens before the document is requested');
	assert.match(component, /async function startPreview\(\)[\s\S]*?previewOpen\.value = true/);
});

test('S4: releasing an off-screen page clears its canvas bitmap, its inline size and its text layer', () => {
	const canvas = { width: 800, height: 1200, style: { width: '400px', height: '600px' } };
	const cleared = [];

	releasePageCanvas(canvas, { replaceChildren: () => cleared.push('cleared') });

	assert.equal(canvas.width, 0, 'the backing store is released');
	assert.equal(canvas.height, 0, 'the backing store is released');
	assert.equal(canvas.style.width, '', 'the stale inline width is dropped so the frame keeps sizing it');
	assert.equal(canvas.style.height, '', 'the stale inline height is dropped so the frame keeps sizing it');
	assert.deepEqual(cleared, ['cleared'], 'the text layer is emptied with the bitmap');

	assert.doesNotThrow(() => releasePageCanvas(null, null), 'a page that never painted is harmless');
	assert.doesNotThrow(() => releasePageCanvas(undefined, undefined));
});

test('S4: pages that leave the viewport release their bitmaps and repaint when they return', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(
		component,
		/function releaseSheet\(page: number\): void \{[\s\S]*?releasePageCanvas\(sheetCanvases\.get\(page\), sheetTextLayers\.get\(page\)\);[\s\S]*?renderedSheets\.delete\(page\);/,
		'a released page drops its painted key so it repaints on return',
	);
	assert.match(
		component,
		/else \{\s*nearSheets\.delete\(page\);\s*releaseSheet\(page\);\s*\}/,
		'the sheet observer releases a page that left the viewport',
	);
	assert.match(
		component,
		/if \(!nearSheets\.has\(page\)\) releaseSheet\(page\);/,
		'a render that finishes after its page left the viewport is released',
	);
});

/**
 * The element block that starts at the `<div>` carrying `marker`, with its nested `<div>`s
 * balanced, so a test can prove what a scrolling container does and does not hold.
 */
function templateElementBlock(source, marker) {
	const markerAt = source.indexOf(marker);
	assert.ok(markerAt > 0, `${marker} is present in the template`);
	const tagStart = source.lastIndexOf('<div', markerAt);
	assert.ok(tagStart >= 0, `${marker} belongs to a div`);
	let depth = 1;
	let index = source.indexOf('>', markerAt) + 1;
	while (depth > 0) {
		const nextOpen = source.indexOf('<div', index);
		const nextClose = source.indexOf('</div>', index);
		assert.ok(nextClose !== -1, `${marker} has a closing tag`);
		if (nextOpen !== -1 && nextOpen < nextClose) {
			depth += 1;
			index = nextOpen + 4;
		} else {
			depth -= 1;
			index = nextClose + 6;
		}
	}

	return source.slice(tagStart, index);
}

test('S5/S6: the dock and the message overlays float over the stage, outside its scroll container', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
	const stage = templateElementBlock(component, 'ref="previewStage"');

	assert.doesNotMatch(stage, /class="preview-dock"/, 'the dock is not inside the scrolling stage');
	assert.doesNotMatch(stage, /preview-message/, 'the loading and error messages are not inside the scrolling stage');
	assert.doesNotMatch(stage, /preview-skeleton/);

	const wrap = templateElementBlock(component, 'class="preview-stage-wrap"');
	assert.match(wrap, /ref="previewStage"/, 'the stage is the scrolling child of the wrapper');
	assert.match(wrap, /class="preview-dock"/, 'the dock floats over the visible stage');
	assert.match(wrap, /class="preview-message preview-loading"/, 'the skeleton message floats over the stage');
	assert.match(wrap, /class="preview-message preview-error"/, 'the error card floats over the stage');
	// One page that fails to render must not block the others: scroll, wheel and keys keep working.
	assert.match(wrap, /class="preview-message preview-error" :class="\{ 'preview-error-page': hasDocument \}"/);
	assert.match(component, /\.preview-error \{ pointer-events: none; \}/);
	assert.match(component, /\.preview-error > \* \{ pointer-events: auto; \}/);
	assert.match(component, /if \(!hasDocument\.value\) return;\s*if \(action === 'prev'\)/);

	assert.match(component, /\.preview-stage-wrap \{[^}]*position:\s*relative/, 'the wrapper is the non-scrolling positioning context');
	assert.match(component, /\.preview-stage \{[^}]*overflow:\s*auto/, 'only the stage scrolls');
	assert.match(component, /\.preview-dock \{[^}]*position:\s*absolute/, 'the dock is positioned against that wrapper');
	assert.doesNotMatch(component, /inset-inline-start:\s*calc\(50% \+ 3\.5rem\)/, 'the dock centers on the stage box, which already excludes the rail');
});

test('S6: closing while the previous engine is being torn down never reopens the dialog', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
	const start = component.indexOf('async function startPreview()');
	const end = component.indexOf('async function loadDocument(', start);
	const body = component.slice(start, end);
	const destroyAt = body.indexOf('await destroyPreviewEngine();');
	const modalAt = body.indexOf('showModal()');
	const guardAt = body.indexOf('if (previewId !== previewRequestId) return;', destroyAt);
	const openAt = body.indexOf('previewOpen.value = true');

	assert.ok(destroyAt > 0 && modalAt > destroyAt, 'the dialog opens after the engine teardown');
	assert.ok(guardAt > destroyAt, 'the preview identity is rechecked after the awaited teardown');
	assert.ok(guardAt < openAt, 'no dialog state is touched before the recheck');
	assert.ok(guardAt < modalAt, 'a close during the teardown cannot reopen the dialog');
});

test('S2/S3: the header holds the filename, rotate, new tab, download and close; the rail is narrow-only', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /class="dialog-bar"/, 'the dialog has one header bar');
	assert.match(component, /\{\{ previewFilename \|\| dialogTitle \}\}/, 'the filename is the dialog title with a localized fallback');
	assert.match(component, /v-if="compactLayout"[\s\S]*?interface\.show_thumbnails/, 'the thumbnails toggle exists on narrow screens only');
	assert.match(component, /<v-button[^>]*class="open-tab"[^>]*:href="previewUrl"/, 'Open in new tab stays a real link');
	assert.match(component, /:hidden="compactLayout && !railOpen"/, 'the rail is hidden on narrow screens until opened');
	assert.match(component, /class="preview-rail"/);
	assert.match(component, /class="preview-dock"/);
});

test('S6: with no document the dock and the empty thumbnail rail stay hidden', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /<nav\b[^>]*\bv-if="hasDocument"[^>]*class="preview-rail"/, 'the empty thumbnail rail is not rendered before a document loads');
	assert.match(component, /<div\b[^>]*\bv-if="hasDocument"[^>]*class="preview-dock"/, 'the dock with its page counter is not rendered before a document loads');
});

test('S51: the preview dialog exposes the agreed toolbar hooks and keeps the zoom and close labels', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	for (const hook of [
		'preview-dialog',
		'preview-stage',
		'preview-sheet-frame',
		'textLayer',
		'zoom-level',
		'zoom-fit',
		'page-prev',
		'page-next',
		'page-number',
		'page-count',
		'fit-width',
		'rotate-page',
		'preview-download',
		'open-tab',
	]) {
		assert.match(component, new RegExp(`class="[^"]*\\b${hook}\\b`), `${hook} hook is present`);
	}

	assert.match(component, /interface\.zoom_in/);
	assert.match(component, /interface\.zoom_out/);
	assert.match(component, /interface\.fit_page/);
	assert.match(component, /interface\.close_preview/);
	assert.match(component, /interface\.open_new_tab/);
	assert.match(component, /interface\.fit_width/);
	assert.match(component, /interface\.rotate_page/);
	assert.match(component, /interface\.page_prev/);
	assert.match(component, /interface\.page_next/);
});

test('S51: the preview reuses the generated document blob for the dialog download and new tab', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /action:\s*'download'/, 'both Studio actions request the generated document blob');
	assert.doesNotMatch(component, /action:\s*'preview'/, 'the item dialog no longer requests the HTML preview document');
	assert.doesNotMatch(component, /safePreviewDocument/, 'the server HTML preview helper is not embedded in the dialog');
	assert.match(component, /URL\.createObjectURL/, 'the blob gets one temporary object URL');
	assert.match(component, /URL\.revokeObjectURL/, 'the temporary object URL is released');
	assert.match(component, /:href="previewUrl"/, 'the new-tab link opens the same blob URL');
	assert.match(component, /preview-download/, 'the dialog download reuses the preview blob');
});

test('S51: the item preview releases its renderer on close, reopen and unmount', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /@close="closePreview"/, 'the native close event cleans up');
	assert.match(component, /onBeforeUnmount\(\(\) => \{[\s\S]*?destroy\(\)/, 'unmount destroys the active renderer');
	assert.match(component, /onBeforeUnmount\(\(\) => \{[\s\S]*?revokeObjectURL/, 'unmount releases the preview URL');
	assert.match(component, /renderToken/, 'stale async renders are ignored');
});

test('S51 follow-up: stale item action outcomes are ignored across context changes, unmount and newer requests', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(
		component,
		/watch\(\s*\(\) => \[props\.collection, props\.primaryKey\][\s\S]*?actionRequestId \+= 1;[\s\S]*?closePreview\(\);[\s\S]*?loading\.value = false;/,
		'changing the record closes any preview, invalidates the in-flight request and clears its busy state',
	);
	assert.match(
		component,
		/function closePreview\(\): void \{\s*const element = dialog\.value;\s*if \(element\?\.open\) element\.close\(\);/,
		'the close lifecycle also closes an open native dialog',
	);
	assert.match(component, /const requestId = \+\+actionRequestId;/, 'each run owns a request identity');
	assert.match(component, /const result = await requestItemDocument\([\s\S]*?if \(requestId !== actionRequestId\) return;/, 'a late success is ignored');
	assert.match(component, /catch \(cause\) \{[\s\S]*?if \(requestId !== actionRequestId\) return;[\s\S]*?error\.value = messageFor/, 'a late failure is ignored');
	assert.match(component, /finally \{[\s\S]*?if \(requestId === actionRequestId\) \{[\s\S]*?loading\.value = false;/, 'a late finally never clears a newer request');
	assert.match(component, /onBeforeUnmount\(\(\) => \{[\s\S]*?actionRequestId \+= 1;/, 'unmount invalidates the in-flight request');
});

test('S2/S1: bundle registers its endpoint, hook, item interface, sidebar layout and collection selector without replacing existing entries', async () => {
	const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
	const entries = manifest['directus:extension'].entries;
	assert.deepEqual(entries.map(({ type, name }) => [type, name]), [
		['endpoint', 'preview'], ['hook', 'initialize'], ['interface', 'pdf-studio-actions'], ['layout', 'pdf-sidebar'], ['interface', 'collection-template'],
	]);
});

test('S51/S2: the preview request consumes the server HTML document as text without a client wrapper', async () => {
	const serverHtml = '<!DOCTYPE html>\n<html><head></head><body><h1>Uno</h1></body></html>';
	const calls = [];
	const api = {
		async get(url, config) {
			calls.push({ url, config });

			return { data: serverHtml };
		},
	};

	const result = await requestItemDocument(api, { collection: 'invoices', id: 'r1', action: 'preview', locale: 'es-MX' });

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/pdf-studio/preview/invoices/r1', 'the kept server preview route is the one requested');
	assert.equal(calls[0].config.responseType, 'text', 'the server HTML document is read as text');
	assert.equal(calls[0].config.headers['Directus-Locale'], 'es-MX');
	assert.equal(result.response.data, serverHtml, 'the server HTML is returned unchanged, with no client-side wrapper');

	const actions = await import('../../src/interface/actions.ts');

	assert.equal('safePreviewDocument' in actions, false);
	assert.equal('previewDocumentHtml' in actions, false);
});

test('S27: only an application/pdf blob can be opened in a new tab', async () => {
	assert.equal(canOpenInTab(new Blob(['x'], { type: 'application/pdf' })), true);
	for (const type of ['text/html', 'image/svg+xml', '']) assert.equal(canOpenInTab(new Blob(['x'], { type })), false, type);

	const source = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
	assert.match(source, /v-if="openableInTab"\s+class="open-tab"/);
});

test('S30: shared selection and part-name rules, and generation clients never fetch a template list', async () => {
	assert.deepEqual(parseSelection([[[['deep']]]]), []);
	assert.deepEqual(parseSelection([' r1, r2 ', 7, null, 'r1', '7']), ['r1', 'r2', '7']);
	assert.equal(isPartName('.hidden.ttf'), true);
	for (const bad of ['.', '..', '', 'a/b', 'a b']) assert.equal(isPartName(bad), false, bad);

	// S2: the template comes from the collection configuration, read on the server. No
	// client builds a template query or lists pdf_templates, so there is no list to pick
	// from and no override to send.
	const requests = [];
	const api = {
		async get(url, config) {
			requests.push({ url, config });
			return { data: new Blob([pdfBytes('out')]), headers: { 'content-disposition': 'attachment; filename="doc.pdf"' } };
		},
	};

	const previewUrl = endpointUrl('', 'preview', 'orders', '1');
	const documentUrl = endpointUrl('', 'document', 'orders', '1');
	const collectionUrl = collectionDocumentUrl('orders', ['1', '2'], 'merged');

	for (const url of [previewUrl, documentUrl, collectionUrl]) {
		assert.doesNotMatch(url, /[?&]template=/, `${url} carries no template override`);
		assert.doesNotMatch(url, /pdf_templates/, `${url} never addresses a template list`);
	}

	await requestItemDocument(api, { collection: 'orders', id: '1', action: 'document' });
	await requestCollectionDocument(api, { collection: 'orders', ids: ['1', '2'], output: 'merged' });

	assert.deepEqual(requests.map((entry) => entry.url), [documentUrl, collectionUrl]);
	assert.ok(
		requests.every((entry) => !/pdf_templates/.test(entry.url) && !/[?&]template=/.test(entry.url)),
		'no generation client ever requests a template list or a template override',
	);
});
