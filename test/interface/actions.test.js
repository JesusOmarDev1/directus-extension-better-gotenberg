import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	clampPage,
	computePreviewScale,
	endpointUrl,
	isReadyForRecordActions,
	ItemActionError,
	nextRotation,
	normalizeRotation,
	notifyToast,
	PREVIEW_FIT_MARGIN_PX,
	previewZoomPercent,
	requestItemDocument,
	stepPreviewZoom,
	suggestedFilename,
	versionMismatchAdvisory,
} from '../../src/interface/actions.ts';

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
	assert.match(source, /target="_blank"/);
	assert.match(source, /rel="noopener"/);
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

	assert.match(component, /from '\.\/pdf-renderer\.ts'/, 'the engine module is imported');
	assert.match(component, /\bopenPdf\b/, 'the engine opens the PDF blob');
	assert.match(component, /<canvas\b/, 'one canvas renders the page');
	assert.match(component, /class="textLayer"/, 'the selectable text layer overlays the canvas');
	assert.doesNotMatch(component, /<iframe/i, 'the HTML frame is gone');
	assert.doesNotMatch(component, /srcdoc/i, 'the HTML preview document is not embedded');
	assert.match(component, /\.destroy\(\)/, 'the renderer is destroyed');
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
