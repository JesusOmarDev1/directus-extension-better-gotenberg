import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { findMatches, foldText, highlightMatches } from '../../src/interface/search.ts';
import { previewShortcut } from '../../src/interface/actions.ts';
import { t } from '../../src/shared/i18n/index.ts';

/** S23: search inside the preview. */

const items = (...strs) => strs.map((str) => ({ str, eol: false }));

test('S23: matching ignores case and accents', () => {
	assert.equal(foldText('Instalación ELÉCTRICA'), 'instalacion electrica');

	const pages = [items('La Instalación'), items('INSTALACION y instalacio\u0301n')];
	const matches = findMatches(pages, 'instalación');

	assert.deepEqual(matches, [
		{ page: 1, parts: [{ item: 0, start: 3, end: 14 }] },
		{ page: 2, parts: [{ item: 0, start: 0, end: 11 }] },
		{ page: 2, parts: [{ item: 0, start: 14, end: 26 }] },
	]);
});

test('S23: a match spans text items and line ends', () => {
	const pages = [[
		{ str: 'Total ', eol: false },
		{ str: 'con', eol: true },
		{ str: '', eol: false },
		{ str: 'I', eol: false },
		{ str: 'VA', eol: false },
	]];

	assert.deepEqual(findMatches(pages, 'total  con iva'), [{
		page: 1,
		parts: [
			{ item: 0, start: 0, end: 6 },
			{ item: 1, start: 0, end: 3 },
			{ item: 3, start: 0, end: 1 },
			{ item: 4, start: 0, end: 2 },
		],
	}]);
});

test('S23: surrounding whitespace in the query is ignored', () => {
	assert.deepEqual(findMatches([items('abc')], '  abc \t'), [{ page: 1, parts: [{ item: 0, start: 0, end: 3 }] }]);
});

test('S23: a blank or unknown query has no matches', () => {
	assert.deepEqual(findMatches([items('abc')], ''), []);
	assert.deepEqual(findMatches([items('abc')], '   '), []);
	assert.deepEqual(findMatches([items('abc')], 'z'), []);
});

function fakeElement(tagName, textContent = '', item = null) {
	const element = {
		getAttribute: (name) => (name === 'data-text-item' && item !== null ? String(item) : null),
		tagName,
		className: '',
		children: [],
		textContent,
		replaceChildren(...nodes) {
			element.children = nodes;
			element.textContent = nodes.map((node) => node.textContent).join('');
		},
	};
	element.ownerDocument = {
		createElement: (name) => fakeElement(name.toUpperCase()),
		createTextNode: (text) => ({ tagName: '#text', textContent: text }),
	};

	return element;
}

test('S23: highlights mark the matched characters, flag the current one and are removed again', () => {
	const pageItems = items('abc abc', 'xyz');
	const divs = [fakeElement('SPAN', 'abc abc', 0), fakeElement('SPAN', 'xyz', 1)];
	const matches = findMatches([pageItems], 'abc');

	const current = highlightMatches(divs, pageItems, matches, matches[1]);

	const marks = divs[0].children.filter((node) => node.tagName === 'MARK');
	assert.deepEqual(marks.map((mark) => [mark.textContent, mark.className]), [['abc', 'search-hit'], ['abc', 'search-hit current']]);
	assert.equal(current, marks[1]);
	assert.equal(divs[0].textContent, 'abc abc');

	assert.equal(highlightMatches(divs, pageItems, [], undefined), null);
	assert.deepEqual(divs[0].children.map((node) => node.tagName), ['#text']);
	assert.equal(divs[0].textContent, 'abc abc');
});

test('S1: empty text items are absent from the page, and the mark still covers the match', () => {
	// PDF.js numbers its empty items but never attaches their elements.
	const pageItems = items('', 'ORDER OS-104', '', 'Alicia Muñoz <VIP> & Cía', 'Total');
	for (const [query, item] of [['VIP', 3], ['ORDER', 1]]) {
		const painted = pageItems.flatMap(({ str }, index) => (str === '' ? [] : [fakeElement('SPAN', str, index)]));
		const matches = findMatches([pageItems], query);

		const current = highlightMatches(painted, pageItems, matches, matches[0]);

		const marked = painted.filter((element) => element.children.some((node) => node.tagName === 'MARK'));
		assert.deepEqual(marked.map((element) => element.getAttribute('data-text-item')), [String(item)], query);
		assert.equal(current?.textContent, query);
		assert.equal(marked[0].textContent, pageItems[item].str);
	}
});

test('S23: Ctrl/Cmd+F is the only modified preview shortcut', () => {
	assert.equal(previewShortcut({ key: 'f', ctrlKey: true }), 'find');
	assert.equal(previewShortcut({ key: 'F', metaKey: true }), 'find');
	assert.equal(previewShortcut({ key: 'f' }), null);
	assert.equal(previewShortcut({ key: 'f', ctrlKey: true, altKey: true }), null);
	assert.equal(previewShortcut({ key: 'f', ctrlKey: true, shiftKey: true }), null);
});

test('S23: the dialog wires the find bar with Directus components, keys and cancellation', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /class="find-toggle"/);
	assert.match(component, /<v-input[\s\S]*?@update:model-value="setSearchQuery"/);
	assert.match(component, /<v-progress-linear indeterminate/);
	assert.match(component, /action === 'escape' && searchOpen\.value\) \{\s*closeSearch\(\);[\s\S]*?closeRail\(\)/, 'Escape closes the find bar first');
	assert.match(component, /stepMatch\(event\.shiftKey \? -1 : 1\)/);
});

test('S23: the find bar strings exist in both locales', () => {
	for (const key of ['search', 'search_placeholder', 'search_previous', 'search_next', 'search_close', 'search_count', 'search_count_none', 'search_reading', 'search_no_results', 'search_no_text', 'search_failed']) {
		for (const locale of ['en-US', 'es-MX']) {
			assert.notEqual(t(locale, `interface.${key}`), `interface.${key}`, `${locale} ${key}`);
			assert.ok(t(locale, `interface.${key}`));
		}
	}
});
