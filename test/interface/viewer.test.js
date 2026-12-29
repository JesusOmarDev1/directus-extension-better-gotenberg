import test from 'node:test';
import assert from 'node:assert/strict';

import { createViewer, RAIL_THUMB_WIDTH } from '../../src/interface/viewer.ts';

/** S4: the preview's viewer state, tested through its interface with a fake PDF engine and view. */

const settle = () => new Promise((resolve) => setImmediate(resolve));
const pdf = () => new Blob(['%PDF'], { type: 'application/pdf' });

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((ok, no) => { resolve = ok; reject = no; });

	return { promise, resolve, reject };
}

function fakeEngine({ pageCount = 3, text = () => 'hello' } = {}) {
	const engine = {
		pageCount,
		renders: [],
		destroyed: 0,
		async size(page, rotation) {
			return rotation % 180 === 0 ? { width: 600, height: 800 } : { width: 800, height: 600 };
		},
		async text(page) { return [{ str: text(page), eol: true }]; },
		async render(page, rotation, scale, canvas, textLayer) {
			engine.renders.push({ page, rotation, scale, thumb: textLayer === null });
		},
		cancelled: [],
		cancel(canvas) { engine.cancelled.push(canvas); },
		async destroy() { engine.destroyed += 1; },
	};

	return engine;
}

function setup({ engine = fakeEngine(), open = async () => engine } = {}) {
	const log = [];
	const canvases = new Map();
	const layers = new Map();
	const canvas = (key) => {
		if (!canvases.has(key)) canvases.set(key, { width: 1, height: 1, style: { width: '1px', height: '1px' } });

		return canvases.get(key);
	};
	const layer = (page) => {
		if (!layers.has(page)) {
			layers.set(page, { released: 0, replaceChildren() { this.released += 1; }, querySelectorAll: () => [] });
		}

		return layers.get(page);
	};
	const view = {
		showDialog: () => log.push('show'),
		tick: async () => {},
		measureStage: () => ({ width: 1200.5, height: 800.5 }),
		observePages: () => log.push('observe'),
		disconnectObservers: () => log.push('disconnect'),
		clearElements: () => log.push('clear'),
		sheetCanvas: (page) => canvas(`sheet-${page}`),
		textLayer: layer,
		textLayerPages: () => layers.keys(),
		thumbCanvas: (page) => canvas(`thumb-${page}`),
		scrollToPage: (page, smooth) => log.push(`scroll:${page}:${smooth ? 'smooth' : 'auto'}`),
		scrollToMark: () => log.push('mark'),
	};
	const viewer = createViewer({
		view,
		loadEngine: async () => open,
		renderFailed: () => 'render failed',
	});

	return { viewer, state: viewer.state, engine, log, canvas, layer };
}

async function opened(options) {
	const context = setup(options);
	await context.viewer.open();
	await context.viewer.show(pdf(), 'a.pdf');

	return context;
}

test('S4: opening shows an empty dialog, then the document loads on page 1 at page fit', async (t) => {
	t.mock.method(URL, 'createObjectURL', () => 'blob:1');
	const { viewer, state, log } = setup();

	await viewer.open();
	assert.equal(state.previewOpen, true);
	assert.equal(state.pageCount, 0);
	assert.ok(log.includes('show'));

	await viewer.show(pdf(), 'a.pdf');
	assert.equal(state.previewUrl, 'blob:1');
	assert.equal(state.previewFilename, 'a.pdf');
	assert.equal(state.openableInTab, true);
	assert.deepEqual([state.pageCount, state.pageNumber, state.rotation, state.fitMode, state.zoom], [3, 1, 0, 'page', 1]);
	assert.equal(viewer.layout(1).scale, 1);
	assert.equal(log.at(-1), 'observe');
});

test('S4: an empty document, a failing engine and a failing page paint report the render failure', async () => {
	const empty = await opened({ engine: fakeEngine({ pageCount: 0 }) });
	assert.equal(empty.state.previewError, 'render failed');

	const broken = await opened({ open: async () => { throw new Error('bad'); } });
	assert.equal(broken.state.previewError, 'render failed');

	const engine = fakeEngine();
	engine.render = async () => { throw new Error('paint'); };
	const { viewer, state } = await opened({ engine });
	viewer.thumbVisible(1, true);
	await settle();
	assert.equal(state.previewError, '', 'a thumbnail failure never interrupts reading');
	viewer.sheetVisible(1, true);
	await settle();
	assert.equal(state.previewError, 'render failed');
});

test('S4: page navigation clamps to the document and follows the scroll position', async () => {
	const { viewer, state, log } = await opened();

	viewer.previousPage();
	assert.equal(state.pageNumber, 1);
	viewer.nextPage();
	viewer.goToPage(99);
	assert.equal(state.pageNumber, 3);
	assert.ok(log.includes('scroll:2:smooth') && log.includes('scroll:3:smooth'));

	viewer.scrolled({ pageTops: [0, 800, 1600], scrollTop: 800, viewportHeight: 600 });
	assert.equal(state.pageNumber, 2);
});

test('S4: zoom and fit repaint at the new scale and keep the current page in place', async () => {
	const { viewer, state, engine, log } = await opened();
	viewer.sheetVisible(1, true);
	viewer.sheetVisible(1, true);
	await settle();
	assert.equal(engine.renders.length, 1, 'an unchanged page is never repainted');

	viewer.zoomIn();
	await settle();
	assert.equal(state.zoom, 1.25);
	assert.equal(log.at(-1), 'scroll:1:auto');
	viewer.refreshSheets();
	await settle();
	assert.equal(engine.renders.at(-1).scale, 1.25);

	viewer.setFitMode('width');
	assert.deepEqual([state.fitMode, state.zoom], ['width', 1]);
	assert.equal(viewer.layout(1).scale, 2);
	for (let step = 0; step < 10; step += 1) viewer.zoomOut();
	assert.equal(state.zoom, 0.5);
	const scrolls = log.length;
	viewer.zoomOut();
	assert.equal(log.length, scrolls, 'zoom at its limit does nothing');
});

test('S4: rotation remeasures, repaints and keeps the current page; a second turn waits for the first', async () => {
	const { viewer, state, engine, log } = await opened();
	viewer.sheetVisible(1, true);
	viewer.thumbVisible(1, true);
	await settle();

	const first = viewer.rotatePage();
	const second = viewer.rotatePage();
	await Promise.all([first, second]);
	await settle();

	assert.equal(state.rotation, 90);
	assert.deepEqual(state.pageSizes[0], { width: 800, height: 600 });
	assert.ok(engine.renders.some((render) => render.rotation === 90 && !render.thumb));
	assert.ok(engine.renders.some((render) => render.rotation === 90 && render.thumb && render.scale === RAIL_THUMB_WIDTH / 800));
	assert.equal(log.at(-1), 'scroll:1:auto');
});

test('S4: a sheet that leaves the viewport is released, even while still painting, and repaints on return', async () => {
	const engine = fakeEngine();
	const { viewer, canvas, layer } = await opened({ engine });
	const paint = deferred();
	let paints = 0;
	engine.render = () => { paints += 1; return paint.promise; };

	viewer.sheetVisible(2, true);
	viewer.sheetVisible(2, false);
	assert.equal(canvas('sheet-2').width, 0);
	assert.equal(layer(2).released, 1);
	paint.resolve();
	await settle();
	assert.equal(layer(2).released, 2, 'the late paint is released too');

	viewer.sheetVisible(2, true);
	assert.equal(paints, 2);
});

test('S4: a page that leaves cancels its render, and the old promise cannot touch the repaint', async () => {
	const engine = fakeEngine();
	const { viewer, state, canvas, layer } = await opened({ engine });
	viewer.openSearch();
	await settle();
	const paints = [];
	engine.render = () => { const paint = deferred(); paints.push(paint); return paint.promise; };
	let highlights = 0;
	layer(2).querySelectorAll = () => { highlights += 1; return []; };

	for (const outcome of ['resolve', 'reject']) {
		viewer.sheetVisible(2, true);
		viewer.sheetVisible(2, false);
		assert.equal(engine.cancelled.at(-1), canvas('sheet-2'));
		viewer.sheetVisible(2, true);
		const released = layer(2).released;
		const count = paints.length;

		paints.at(-2)[outcome](new Error('late'));
		await settle();
		assert.equal(state.previewError, '');
		assert.equal(layer(2).released, released, 'the new render is not released');
		assert.equal(highlights, 0, 'the old render highlights nothing');
		viewer.sheetVisible(2, true);
		assert.equal(paints.length, count, 'the new render stays marked');
		viewer.sheetVisible(2, false);
	}
});

test('S3: a thumbnail that leaves the rail is cancelled and released, and repaints on return', async () => {
	const engine = fakeEngine();
	const { viewer, canvas } = await opened({ engine });
	const paint = deferred();
	let paints = 0;
	engine.render = (page, rotation, scale, target) => {
		paints += 1;
		target.width = 66;

		return paint.promise;
	};

	viewer.thumbVisible(2, true);
	viewer.thumbVisible(2, false);
	assert.equal(engine.cancelled.at(-1), canvas('thumb-2'));
	assert.equal(canvas('thumb-2').width, 0);
	canvas('thumb-2').width = 66;
	paint.resolve();
	await settle();
	assert.equal(canvas('thumb-2').width, 0, 'the late paint is released too');

	viewer.thumbVisible(2, true);
	assert.equal(paints, 2);
});

test('S4: search reads the text once, walks matches both ways and closes clean', async () => {
	const engine = fakeEngine({ text: (page) => (page === 2 ? 'nothing' : 'hello') });
	const { viewer, state, log } = await opened({ engine });
	viewer.state.railOpen = true;

	assert.equal(viewer.openSearch(), true);
	assert.deepEqual([state.searchOpen, state.railOpen, viewer.searchStatus()], [true, false, 'reading']);
	await settle();
	assert.equal(viewer.searchStatus(), 'ready');

	viewer.setSearchQuery('hello');
	assert.equal(state.matches.length, 2);
	assert.ok(log.includes('scroll:1:auto'), 'an unpainted match scrolls to its page');
	viewer.stepMatch(-1);
	assert.equal(state.matchIndex, 1);
	viewer.stepMatch(1);
	assert.equal(state.matchIndex, 0);
	viewer.setSearchQuery('zzz');
	assert.equal(viewer.searchStatus(), 'no_results');

	viewer.closeSearch();
	assert.deepEqual([state.searchOpen, state.searchQuery, state.matches.length], [false, '', 0]);
});

test('S4: search reports missing text and failed reads, and needs a document', async () => {
	assert.equal(setup().viewer.openSearch(), false);

	const blank = await opened({ engine: fakeEngine({ text: () => ' ' }) });
	blank.viewer.openSearch();
	await settle();
	assert.equal(blank.viewer.searchStatus(), 'no_text');

	const engine = fakeEngine();
	engine.text = async () => { throw new Error('read'); };
	const failed = await opened({ engine });
	failed.viewer.openSearch();
	await settle();
	assert.equal(failed.viewer.searchStatus(), 'failed');
});

test('S4: text read from a closed document is dropped', async () => {
	const engine = fakeEngine();
	const read = deferred();
	engine.text = () => read.promise;
	const { viewer, state } = await opened({ engine });
	viewer.openSearch();
	viewer.close();
	read.resolve([{ str: 'old', eol: true }]);
	await settle();

	assert.equal(state.searchPages, null);
	assert.equal(state.searchReading, false);
	assert.equal(state.searchOpen, false);
});

test('S4: the rail toggles only in the compact layout, starts closed and a layout switch closes it', async () => {
	const { viewer, state } = await opened();

	assert.equal(viewer.toggleRail(), false);
	assert.equal(state.railOpen, false);
	viewer.setCompact(true);
	assert.equal(viewer.toggleRail(), true);
	assert.equal(state.railOpen, true);
	viewer.closeRail();
	assert.equal(state.railOpen, false);
	viewer.toggleRail();
	viewer.setCompact(false);
	assert.equal(state.railOpen, false);
	state.railOpen = true;
	await viewer.open();
	assert.equal(state.railOpen, false);
});

test('S4: a newer run or a cancel makes an older run stale, and closing aborts it', async () => {
	const { viewer } = setup();

	const first = viewer.startRun();
	assert.equal(first.isCurrent(), true);
	const second = viewer.startRun();
	assert.equal(first.isCurrent(), false);
	viewer.cancelRun();
	assert.equal(second.isCurrent(), false);

	const third = viewer.startRun();
	viewer.close();
	assert.equal(third.signal.aborted, true);
});

test('S4: close releases the engine and the URL and resets the document state', async (t) => {
	const revoked = [];
	t.mock.method(URL, 'createObjectURL', () => 'blob:1');
	t.mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url));
	const { viewer, state, engine, log } = await opened();
	viewer.zoomIn();
	state.previewError = 'x';

	viewer.close();
	viewer.close();
	assert.equal(engine.destroyed, 1);
	assert.deepEqual(revoked, ['blob:1']);
	assert.deepEqual(
		[state.previewOpen, state.previewUrl, state.previewError, state.previewFilename, state.pageCount, state.zoom],
		[false, '', '', '', 0, 1],
	);
	assert.ok(log.includes('disconnect') && log.includes('clear'));
});

test('S4: destroy (unmount) aborts the run, destroys the engine once and releases the URL', async (t) => {
	const revoked = [];
	t.mock.method(URL, 'createObjectURL', () => 'blob:1');
	t.mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url));
	const { viewer, engine } = await opened();
	const run = viewer.startRun();

	viewer.destroy();
	viewer.destroy();
	assert.equal(run.signal.aborted, true);
	assert.equal(run.isCurrent(), false);
	assert.equal(engine.destroyed, 1);
	assert.deepEqual(revoked, ['blob:1']);
});

test('S4: a close while the engine is opening destroys it, and one during open never shows the dialog', async () => {
	const engine = fakeEngine();
	const pending = deferred();
	const late = setup({ engine, open: () => pending.promise });
	await late.viewer.open();
	const shown = late.viewer.show(pdf(), 'a.pdf');
	await settle();
	late.viewer.close();
	pending.resolve(engine);
	await shown;
	assert.equal(engine.destroyed, 1);
	assert.equal(late.state.pageCount, 0);

	const early = setup();
	const opening = early.viewer.open();
	early.viewer.close();
	await opening;
	assert.equal(early.state.previewOpen, false);
	assert.ok(!early.log.includes('show'));
});

test('S4: showing a document on a closed preview does nothing', async () => {
	const { viewer, state } = setup();
	await viewer.show(pdf(), 'a.pdf');

	assert.equal(state.previewUrl, '');
});

test('S4: a protected preview is shown but never offered to a new tab', async (t) => {
	t.mock.method(URL, 'createObjectURL', () => 'blob:1');
	const { viewer, state } = setup();

	await viewer.open();
	await viewer.show(pdf(), 'a.pdf', true);

	assert.deepEqual([state.previewUrl, state.openableInTab, state.protectedPreview, state.pageCount], ['blob:1', false, true, 3]);

	viewer.close();
	assert.equal(state.protectedPreview, false);
});
