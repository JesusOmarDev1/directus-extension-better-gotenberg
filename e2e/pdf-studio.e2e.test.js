import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
	assertE2EConfig,
	E2E_EMAIL,
	E2E_PASSWORD,
	E2E_URL,
	loginApi,
	createApi,
	countFilesAndFolders,
	createTemplate,
	deleteTemplate,
	ensureSettings,
	firstThemeId,
	getMe,
	setLanguage,
	uniqueTag,
} from './support.js';

/**
 * S25: real-browser E2E against a disposable Directus 12 host.
 *
 * The suite uses `pdf_templates` as its source collection (two template rows are
 * both records and templates), so it needs no schema mutation beyond the extension
 * initialization and cleans up every row it creates. It verifies the collection
 * sidebar selector, merged/ZIP downloads, localized copy, endpoint error surfacing
 * and that Directus Files/Folders counts do not move.
 */

let token;
let api;
let browser;
let context;
let page;
let originalLanguage;
let themeId;
let tag;
let e2eTemplates;
let baseline;
let downloads;

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function dismissLicenseModal() {
	await page.waitForTimeout(500);
	for (const text of ['Skip', 'Remind Later']) {
		const button = page.locator('button', { hasText: text }).first();
		if (await button.count() > 0 && await button.isVisible().catch(() => false)) {
			await button.click();
			await page.waitForTimeout(300);
		}
	}
}

async function loginUi() {
	await page.goto(`${E2E_URL}/admin/login`);
	await page.locator('input[type="email"]').fill(E2E_EMAIL);
	await page.locator('input[type="password"]').fill(E2E_PASSWORD);
	await page.getByRole('button', { name: /sign in/i }).click();
	await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30000 });
	await dismissLicenseModal();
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
	const summary = page.locator('.pdf-collection-sidebar summary');
	await summary.waitFor({ timeout: 15000 });
	const details = page.locator('.pdf-collection-sidebar');
	if (!(await details.getAttribute('open'))) await summary.click();
	await page.locator('.pdf-collection-sidebar .pdf-section-body').waitFor({ timeout: 15000 });
}

async function chooseTemplate(name) {
	const select = page.locator('.pdf-collection-sidebar select');
	await select.waitFor({ timeout: 15000 });
	await select.selectOption({ label: name });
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

before(async () => {
	assertE2EConfig();

	token = await loginApi();
	api = createApi(token);
	await ensureSettings(api);
	const me = await getMe(api);
	originalLanguage = me.language ?? 'en-US';
	await setLanguage(api, 'es-MX');

	tag = uniqueTag();
	themeId = await firstThemeId(api);
	const base = { collection: 'pdf_templates', theme: themeId };
	const templateA = await createTemplate(api, { ...base, name: `E2E Support A ${tag}`, html: `<p>{{ $name }}</p><p>E2E-A-${tag}</p>` });
	const templateB = await createTemplate(api, { ...base, name: `E2E Support B ${tag}`, html: `<p>{{ $name }}</p><p>E2E-B-${tag}</p>` });
	const broken = await createTemplate(api, { ...base, name: `E2E Broken ${tag}`, html: `{{/if}} E2E-Broken-${tag}` });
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

	browser = await chromium.launch({ headless: true });
	context = await browser.newContext({ acceptDownloads: true });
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
			if (e2eTemplates) {
				await deleteTemplate(api, e2eTemplates.a);
				await deleteTemplate(api, e2eTemplates.b);
				await deleteTemplate(api, e2eTemplates.broken);
			}
			if (originalLanguage) await setLanguage(api, originalLanguage).catch(() => {});
		}
		if (downloads) await rm(downloads, { recursive: true, force: true }).catch(() => {});
	}
});

test('S25: collection sidebar selects a named template and downloads merged PDF + ZIP in Spanish', async () => {
	await openTemplateCollection();
	await selectRows(e2eTemplates.selected);
	await openSidebar();

	const select = page.locator('.pdf-collection-sidebar select');
	await select.waitFor({ timeout: 15000 });
	const options = await select.locator('option').allTextContents();
	assert.ok(options.some((text) => text.includes(`E2E Support A ${tag}`)), 'template names are shown in the selector');
	assert.ok(options.some((text) => text.includes(`E2E Support B ${tag}`)), 'all readable templates are listed');

	await page.getByText('Seleccionados: 2', { exact: true }).waitFor();
	await page.getByText('Combinar: 1 PDF combinado.', { exact: true }).waitFor();
	await page.getByText('ZIP con 2 documentos.', { exact: true }).waitFor();

	await chooseTemplate(`E2E Support A ${tag}`);
	const merged = await downloadWith('Combinar y descargar PDF');
	assert.match(merged.request.url(), new RegExp(`template=${escapeRegExp(String(e2eTemplates.a))}(?:&|$)`));
	assert.match(merged.request.url(), /output=merged(?:&|$)/);
	assert.match(merged.filename, /2-documents\.pdf$/);
	assert.equal(merged.bytes.subarray(0, 5).toString('latin1'), '%PDF-');

	await chooseTemplate(`E2E Support A ${tag}`);
	const zip = await downloadWith('Descargar ZIP');
	assert.match(zip.request.url(), new RegExp(`template=${escapeRegExp(String(e2eTemplates.a))}(?:&|$)`));
	assert.match(zip.request.url(), /output=zip(?:&|$)/);
	assert.match(zip.filename, /2-documents\.zip$/);
	assert.equal(zip.bytes.subarray(0, 2).toString('latin1'), 'PK');
	const zipText = zip.bytes.toString('latin1');
	assert.match(zipText, /0001\.pdf/);
	assert.match(zipText, /0002\.pdf/);
});

test('S22: a broken selected template shows the endpoint Spanish diagnostic in the sidebar', async () => {
	await openTemplateCollection();
	await selectRows(e2eTemplates.selected);
	await openSidebar();
	await chooseTemplate(`E2E Broken ${tag}`);
	await page.getByRole('button', { name: 'Combinar y descargar PDF', exact: true }).click();
	const alert = page.locator('.pdf-collection-sidebar [role="alert"]').last();
	await alert.waitFor({ timeout: 30000 });
	const text = await alert.innerText();
	assert.match(text, new RegExp(escapeRegExp(String(e2eTemplates.broken))));
	assert.match(text, /no se puede renderizar/i);
});

test('S21/S25: sidebar switches between Spanish and English localized copy', async () => {
	await setLanguage(api, 'en-US');
	await openTemplateCollection();
	await selectRows(e2eTemplates.selected);
	await openSidebar();
	await page.getByText('Selected: 2', { exact: true }).waitFor();
	await page.getByRole('button', { name: 'Merge and download PDF', exact: true }).waitFor();
	await page.getByRole('button', { name: 'Download ZIP', exact: true }).waitFor();
	await setLanguage(api, 'es-MX');
});

test('S25: interactive downloads never mutate Directus Files or Folders', async () => {
	const afterCounts = await countFilesAndFolders(api);
	assert.deepEqual(afterCounts, baseline, 'directus_files/directus_folders counts stay unchanged');
});
