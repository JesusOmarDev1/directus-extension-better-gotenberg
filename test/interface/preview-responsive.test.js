import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * S10, S12, S13: the preview dialog is usable on phones (portrait and landscape),
 * tablets and large screens.
 *
 * The rules are pinned on the component source the build consumes: the compact
 * layout includes short landscape viewports, the rail stays closed until its toggle
 * opens it, the header groups its header and action controls, a labeled button never
 * uses the fixed-square `icon` form, touch and narrow layouts raise every dialog
 * control to 44px, and large screens show the rotate and new-tab labels.
 */

async function componentSource() {
	return readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
}

/** Returns the balanced-brace CSS block that starts at `marker`. */
function cssBlock(source, marker) {
	const start = source.indexOf(marker);
	assert.notEqual(start, -1, `${marker} exists`);
	const open = source.indexOf('{', start);
	let depth = 0;
	for (let index = open; index < source.length; index += 1) {
		if (source[index] === '{') depth += 1;
		else if (source[index] === '}') {
			depth -= 1;
			if (depth === 0) return source.slice(open + 1, index);
		}
	}
	assert.fail(`${marker} is not closed`);
}

const COMPACT_MEDIA = '@media (max-width: 700px), (max-height: 500px) {';
const TOUCH_MEDIA = '@media (max-width: 700px), (max-height: 500px), (pointer: coarse) {';
const SHORT_LANDSCAPE_MEDIA = '@media (max-height: 500px) and (orientation: landscape) {';

test('S10/S13: header controls keep their hit area and the compact header groups header and actions', async () => {
	const component = await componentSource();
	const compact = cssBlock(component, COMPACT_MEDIA);

	assert.match(
		component,
		/\.dialog-bar :deep\(button\.button\),\s*\.dialog-bar :deep\(a\.button\) \{[^}]*flex:\s*0 0 auto/,
		'header buttons and the new-tab link never shrink below their hit area',
	);
	assert.match(
		compact,
		/\.dialog-bar \{[^}]*display:\s*grid[^}]*grid-template-areas:\s*"rail title close"\s*"actions actions actions"/,
		'the compact header puts the rail toggle, filename and close on the first row and the actions on their own row',
	);
	assert.match(compact, /\.dialog-title \{[^}]*grid-area:\s*title/, 'the filename is part of the header group');
	assert.match(compact, /\.bar-actions \{[^}]*grid-area:\s*actions/, 'rotate, open in new tab and download are grouped as actions');
	assert.match(compact, /\.dialog-close \{ grid-area: close; \}/, 'close stays with the header group');
});

test('S10: touch and compact layouts keep every dialog control at 44px and desktops at 36px', async () => {
	const component = await componentSource();
	const coarse = cssBlock(component, TOUCH_MEDIA);

	for (const selector of [
		'.dialog-bar :deep(button.button)',
		'.dialog-bar :deep(a.button)',
		'.preview-dock :deep(button.button)',
		'.fit-button',
		'.preview-retry',
		'.rail-thumb',
	]) {
		assert.ok(
			coarse.includes(selector),
			`${selector} is raised on touch and compact layouts`,
		);
	}
	assert.match(coarse, /min-block-size:\s*2\.75rem/, 'touch targets are 44px tall');
	assert.match(coarse, /min-inline-size:\s*2\.75rem/, 'touch targets are 44px wide');

	assert.match(
		component,
		/\.dialog-bar :deep\(button\.button\),\s*\.dialog-bar :deep\(a\.button\) \{\s*flex:\s*0 0 auto;\s*min-block-size:\s*2\.25rem;\s*min-inline-size:\s*2\.25rem;/,
		'desktop header controls are at least 36px in both directions',
	);
	assert.match(component, /\.preview-dock :deep\(button\.button\) \{[^}]*min-block-size:\s*2\.25rem/, 'desktop dock buttons are at least 36px');
	assert.match(component, /\.fit-button \{[^}]*min-block-size:\s*2\.25rem/, 'desktop fit buttons are at least 36px');
});

test('S10/S13: large screens label rotate and open in new tab without the fixed-square icon button', async () => {
	const component = await componentSource();
	const rotateTag = component.match(/<v-button[^>]*class="rotate-page"[^>]*>/)?.[0] ?? '';
	const rotate = component.slice(component.indexOf('class="rotate-page"'), component.indexOf('class="open-tab"'));
	const openTab = component.slice(component.indexOf('class="open-tab"'), component.indexOf('class="preview-download"'));

	assert.notEqual(rotateTag, '', 'the rotate button exists');
	assert.doesNotMatch(rotateTag, /\sicon(?:\s|$)/, 'a labeled button never uses the fixed-square icon prop');
	assert.match(rotate, /<v-icon name="rotate_90_degrees_cw" small aria-hidden="true" \/>/, 'rotate keeps its recognizable icon');
	assert.match(rotate, /<span class="control-label">\{\{ ui\('interface\.rotate_page'\) \}\}<\/span>/, 'the rotate button carries its label');
	assert.match(openTab, /<span class="control-label">\{\{ ui\('interface\.open_new_tab'\) \}\}<\/span>/, 'the new-tab link carries its label');
	assert.match(
		component,
		/\.control-label \{[^}]*clip-path:\s*inset\(50%\)/,
		'the label is visually hidden where space is tight, leaving the accessible name',
	);

	const compact = cssBlock(component, COMPACT_MEDIA);
	assert.match(
		compact,
		/\.dialog-bar :deep\(\.rotate-page\.button\) \{[^}]*inline-size:\s*2\.75rem[^}]*padding-inline:\s*0/,
		'compact icon-only rotate stays a 44px square',
	);

	const wide = cssBlock(component, '@media (min-width: 1024px) {');

	assert.match(wide, /\.control-label \{[^}]*clip-path:\s*none/, 'large screens show the label');
	assert.match(wide, /\.dialog-bar :deep\(\.rotate-page\.button\),\s*\.dialog-bar :deep\(\.open-tab a\.button\) \{[^}]*inline-size:\s*auto/, 'large screens let the labelled control grow');
});

test('S11: the Page|Width fit control is shown on every screen size, including phones', async () => {
	const component = await componentSource();
	const dockStart = component.indexOf('class="dock-fit"');
	const dockFit = component.slice(dockStart, component.indexOf('</dialog>', dockStart));

	assert.doesNotMatch(dockFit, /:hidden=/, 'the fit control is never hidden by the narrow layout');
	assert.match(dockFit, /:aria-label="ui\('interface\.fit_page'\)"/, 'Page keeps its full accessible name on phones');
	assert.match(dockFit, /:aria-label="ui\('interface\.fit_width'\)"/, 'Width keeps its full accessible name on phones');
	assert.match(dockFit, /ui\('interface\.fit_page_short'\)/, 'the narrow visible label comes from the catalog');
	assert.match(dockFit, /ui\('interface\.fit_width_short'\)/, 'the narrow visible label comes from the catalog');
	assert.match(component, /\.fit-label-short \{[^}]*display:\s*none/, 'the short labels are hidden where the full label fits');
});

test('S11/S13: the narrow dock wraps to two rows, short landscape keeps one slim row, and the reserves clear the dock', async () => {
	const component = await componentSource();
	const compact = cssBlock(component, COMPACT_MEDIA);
	const landscape = cssBlock(component, SHORT_LANDSCAPE_MEDIA);
	const base = component.slice(0, component.indexOf(COMPACT_MEDIA));

	assert.match(compact, /\.preview-dock \{[^}]*flex-wrap:\s*wrap/, 'the narrow dock wraps the fit segment onto its own row');
	assert.match(compact, /\.preview-dock \{[^}]*max-inline-size:\s*calc\(100% - /, 'the narrow dock never exceeds the stage width');
	assert.match(compact, /\.preview-pages \{[^}]*padding-block-end:\s*8\.5rem/, 'the pages reserve grows to clear the taller narrow dock');

	assert.match(landscape, /\.dialog-bar \{[^}]*grid-template-areas:\s*"rail title actions close"/, 'short landscape keeps the header on one compact row');
	assert.match(landscape, /\.preview-dock \{[^}]*flex-wrap:\s*nowrap/, 'short landscape keeps the dock on one slim row');
	assert.match(landscape, /\.preview-pages \{[^}]*padding-block-end:\s*3\.875rem/, 'short landscape reserves only the one-row dock height so the document gets the height');
	assert.match(landscape, /\.bar-actions \{[^}]*flex-wrap:\s*nowrap/, 'the actions stay on the header row in short landscape');

	const baseReserve = base.match(/\.preview-pages \{[^}]*padding-block-end:\s*([0-9.]+)rem/);
	const compactReserve = compact.match(/\.preview-pages \{[^}]*padding-block-end:\s*([0-9.]+)rem/);
	const landscapeReserve = landscape.match(/\.preview-pages \{[^}]*padding-block-end:\s*([0-9.]+)rem/);
	assert.ok(baseReserve && compactReserve && landscapeReserve, 'all reserves are expressed in rem');
	assert.ok(Number(compactReserve[1]) > Number(baseReserve[1]), 'the compact reserve is larger than the wide one');
	assert.ok(Number(landscapeReserve[1]) < Number(compactReserve[1]), 'the short landscape reserve is smaller than the wrapped one');

	assert.match(component, /\.fit-label-short \{[^}]*display:\s*none/, 'wide screens show the full label only');
	assert.match(compact, /\.fit-label-full \{[^}]*display:\s*none/, 'compact screens hide the full label visually');
	assert.match(compact, /\.fit-label-short \{[^}]*display:\s*inline/, 'compact screens show the short label');
});

test('S12: the compact layout includes short landscape in JS and CSS, the rail starts closed and Escape closes it first', async () => {
	const component = await componentSource();
	const compact = cssBlock(component, COMPACT_MEDIA);

	assert.match(
		component,
		/window\.matchMedia\('\(max-width: 700px\), \(max-height: 500px\)'\)/,
		'the JS compact query matches the CSS compact media query',
	);
	assert.match(compact, /\.preview-rail \{[^}]*position:\s*absolute/, 'the compact rail overlays the stage in portrait and short landscape');
	assert.match(
		component,
		/if \(action === 'escape'\) \{\s*if \(compactLayout\.value && railOpen\.value\) \{\s*closeRail\(\);\s*return;\s*\}\s*closeDialog\(\);/,
		'Escape closes the compact rail before closing the dialog',
	);
});

test('S13: the header template groups header controls apart from the three actions', async () => {
	const component = await componentSource();
	const bar = component.slice(component.indexOf('class="dialog-bar"'), component.indexOf('class="preview-body"'));

	const railAt = bar.indexOf('class="rail-toggle"');
	const titleAt = bar.indexOf('class="dialog-title"');
	const actionsAt = bar.indexOf('class="bar-actions"');
	const rotateAt = bar.indexOf('class="rotate-page"');
	const openTabAt = bar.indexOf('class="open-tab"');
	const downloadAt = bar.indexOf('class="preview-download"');
	const closeAt = bar.indexOf('class="dialog-close"');

	assert.ok(railAt > 0 && titleAt > railAt && actionsAt > titleAt, 'the header group comes first: rail toggle, filename, close');
	assert.ok(rotateAt > actionsAt && openTabAt > rotateAt && downloadAt > openTabAt, 'the actions group holds rotate, open in new tab and download in order');
	assert.ok(closeAt > downloadAt, 'close sits with the header group after the actions');
	assert.match(bar.slice(actionsAt, closeAt), /<\/div>/, 'the actions group closes before the close button');
	assert.doesNotMatch(bar.slice(actionsAt, closeAt), /class="dialog-close"/, 'close is not part of the actions group');
});

test('S20: the new-tab control is a v-button that stays a real link, and only thumbnails stay hand-made', async () => {
	const component = await componentSource();
	const template = component.slice(0, component.indexOf('<script'));

	assert.match(template, /<v-button\s+v-if="openableInTab"\s+class="open-tab"[^>]*outlined[^>]*:href="previewUrl"/, 'href makes v-button render an anchor in a new tab');
	assert.doesNotMatch(template, /<a\s/);
	assert.equal((template.match(/<button\b/g) ?? []).length, 1);
	assert.match(template, /<button[\s\S]{0,200}class="rail-thumb"/);
	assert.equal((template.match(/<v-radio\b/g) ?? []).length, 2, 'the fit control is two native radios, which carry aria-pressed');
});

test('S14: the dialog title falls back to the localized title until the filename arrives', async () => {
	const component = await componentSource();

	assert.match(
		component,
		/<h2 class="dialog-title">\{\{ previewFilename \|\| dialogTitle \}\}<\/h2>/,
		'the empty header title while generating or on error shows the existing dialogTitle',
	);
	assert.match(component, /const dialogTitle = ui\('interface\.dialog_preview_title'\)/, 'the fallback is the existing catalog title');
});

test('S14: the zoom percentage reflects the current page scale, not the first page', async () => {
	const component = await componentSource();

	assert.match(
		component,
		/const zoomPercent = computed\(\(\) => previewZoomPercent\(pageLayouts\.value\[pageNumber\.value - 1\]\?\.scale \|\| 1\)\)/,
		'the dock percentage follows the current page layout',
	);
});

test('S14: the dialog title reserves its space with a logical end margin for RTL', async () => {
	const component = await componentSource();
	const base = cssBlock(component, '.dialog-title {');

	assert.match(base, /margin-inline-end:\s*auto/, 'the title pushes the header actions away with a logical margin');
	assert.doesNotMatch(base, /margin:\s*0 auto 0 0/, 'the physical left/right margin shorthand is gone');
});

test('the rail toggle reports its state and focus follows the rail', async () => {
	const { focusRail, markRailToggle } = await import('../../src/interface/actions.ts');
	const attributes = {};
	const focused = [];
	const button = { setAttribute: (name, value) => { attributes[name] = value; }, focus: () => focused.push('toggle') };
	const toggle = { querySelector: () => button };
	const current = { focus: () => focused.push('thumb') };
	const rail = { querySelector: () => current };

	markRailToggle(toggle, false, 'rail-1');
	assert.deepEqual(attributes, { 'aria-expanded': 'false', 'aria-controls': 'rail-1' });
	markRailToggle(toggle, true, 'rail-1');
	assert.equal(attributes['aria-expanded'], 'true');

	focusRail(true, toggle, rail);
	focusRail(false, toggle, rail);
	assert.deepEqual(focused, ['thumb', 'toggle']);

	const component = await componentSource();
	assert.match(component, /<nav[^>]*:id="railId"/);
	assert.match(component, /markRailToggle\(/);
	assert.match(component, /function toggleRail\(\)[\s\S]{0,300}focusRail\(/);
	assert.match(component, /function closeRail\(\)[\s\S]{0,200}focusRail\(false/);
});

test('S19: with enlarged text the dialog scrolls instead of letting the dock cover the warning', async () => {
	const source = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(source, /\ndialog \{[^}]*overflow: auto; \}/);
	assert.match(source, /\.preview-body \{[^}]*min-block-size: 10rem;/);
});
