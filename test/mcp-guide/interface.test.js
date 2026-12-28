import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { enUS, esMX, t } from '../../src/shared/i18n/index.ts';

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

test('S3: the bundle declares the MCP guide as an alias presentation interface', async () => {
	const manifest = JSON.parse(await read('package.json'))['directus:extension'];
	const entry = manifest.entries.find((item) => item.name === 'pdf-studio-mcp-guide');

	assert.deepEqual(entry, { type: 'interface', name: 'pdf-studio-mcp-guide', source: 'src/mcp-guide/index.ts' });

	const source = await read('src/mcp-guide/index.ts');

	assert.match(source, /id: 'pdf-studio-mcp-guide'/);
	assert.match(source, /types: \['alias'\]/);
	assert.match(source, /localTypes: \['presentation'\]/);
	assert.match(source, /options: \[\]/);
});

test('S4: the guide is built from native Directus components with a read-only code editor', async () => {
	const component = await read('src/mcp-guide/guide.vue');

	for (const tag of ['v-notice', 'v-tabs', 'v-tab', 'v-tabs-items', 'v-tab-item', 'v-button', 'v-icon']) {
		assert.match(component, new RegExp(`<${tag}[\\s>]`), tag);
	}

	assert.match(component, /<interface-input-code[^>]*:value="agent\.code"[^>]*:language="agent\.language"[^>]*line-number[^>]*disabled/s);
});

test('S3: the guide warns while mcp_enabled is off in the form and builds URLs from the location', async () => {
	const component = await read('src/mcp-guide/guide.vue');

	assert.match(component, /inject[^(]*\('values'/);
	assert.match(component, /values\.value\.mcp_enabled !== true/);
	assert.match(component, /v-if="off" type="warning"/);
	assert.match(component, /studioBaseUrl\(window\.location\.href\)/);
	assert.doesNotMatch(component, /useApi|useStores|localStorage|document\.cookie/, 'no real token is ever read');
});

test('S7: each tab shows its logo as decoration and every tab stays reachable', async () => {
	const component = await read('src/mcp-guide/guide.vue');

	assert.match(component, /<v-tab [^>]*>\s*<span[^>]*class="mcp-logo"[^>]*aria-hidden="true"[^>]*\/>\s*\{\{ agent\.label \}\}/);
	assert.match(component, /background-color: currentColor/);
	assert.match(component, /:deep\(\.v-tabs\) \{[^}]*flex-wrap: wrap/);
	assert.match(component, /ui\('mcp_guide\.token', \{ url: base \}\)/);
});

test('S3: copying is announced and falls back to selecting the code', async () => {
	const component = await read('src/mcp-guide/guide.vue');

	assert.match(component, /navigator\.clipboard\.writeText\(/);
	assert.match(component, /selectAllChildren/);
	assert.match(component, /role="status"/);
	assert.match(component, /mcp_guide\.copy_manually/);
});

test('S3: every MCP guide message exists and is translated in both locales', async () => {
	const keys = Object.keys(enUS).filter((key) => key.startsWith('mcp_guide.'));

	assert.ok(keys.length > 0);
	for (const key of keys) {
		assert.ok(esMX[key]?.trim(), `${key} has Spanish copy`);
		assert.notEqual(esMX[key], enUS[key], `${key} is translated`);
	}

	const source = (await read('src/mcp-guide/guide.vue')) + (await read('src/mcp-guide/index.ts'));
	for (const [, key] of source.matchAll(/'(mcp_guide\.[a-z_.]+)'/g)) assert.ok(key in enUS, key);
	for (const agent of ['claude', 'cursor', 'vscode', 'codex', 'pi', 'opencode']) {
		for (const part of ['intro', 'check']) assert.ok(`mcp_guide.${agent}.${part}` in enUS, `${agent}.${part}`);
	}

	for (const locale of ['en-US', 'es-MX']) {
		const token = t(locale, 'mcp_guide.token', { url: 'https://example.test/directus' });
		assert.match(token, /DIRECTUS_URL.+https:\/\/example\.test\/directus/);
		assert.match(token, /DIRECTUS_TOKEN/);
		for (const agent of ['codex', 'pi']) assert.ok(t(locale, `mcp_guide.${agent}.intro`).includes('${DIRECTUS_URL}'), agent);

		assert.match(t(locale, 'mcp_guide.about'), /MCP/);
		assert.match(t(locale, 'mcp_guide.saving'), /Settings > AI > Model Context Protocol|Ajustes > IA > Model Context Protocol/);
		assert.match(t(locale, 'mcp_guide.saving'), /Playwright/);
		assert.match(t(locale, 'mcp_guide.token'), /pdf_templates/);
	}
});
