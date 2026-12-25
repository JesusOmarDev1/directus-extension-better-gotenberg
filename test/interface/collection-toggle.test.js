import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	COLLECTION_ENABLED_FIELD,
	COLLECTION_TEMPLATE_FIELD,
	collectionActionHintKey,
	collectionActionState,
} from '../../src/shared/collection-actions.ts';
import { t } from '../../src/shared/i18n/index.ts';

/** A component's source plus the composable it shares with the other surface. */
async function withStudioContext(component) {
	const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

	return (await read(component)) + (await read('../../src/shared/studio-context.ts'));
}

test('S3: the shared rule offers the actions only for an enabled collection with a valid template assignment', () => {
	assert.equal(COLLECTION_ENABLED_FIELD, 'pdf_studio_enabled');
	assert.equal(COLLECTION_TEMPLATE_FIELD, 'pdf_studio_template_ref');

	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } }), 'enabled');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: '7', collection: 'pdf_templates' } }), 'enabled');

	assert.notEqual(collectionActionState({ pdf_studio_enabled: false, pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } }), 'enabled');
	assert.equal(collectionActionState({ pdf_studio_enabled: true }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: null }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: '', collection: 'pdf_templates' } }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: 0, collection: 'pdf_templates' } }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: -3, collection: 'pdf_templates' } }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: 1.5, collection: 'pdf_templates' } }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: 'abc', collection: 'pdf_templates' } }), 'unassigned');
	assert.equal(collectionActionState({ pdf_studio_enabled: true, pdf_studio_template_ref: { key: {}, collection: 'pdf_templates' } }), 'unassigned');
});

test('S2/S3: a collection whose flag is absent or not strictly true is disabled, and missing metadata fails closed', () => {
	assert.equal(collectionActionState({ pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } }), 'disabled');
	assert.equal(collectionActionState({ pdf_studio_enabled: 'true', pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } }), 'disabled');
	assert.equal(collectionActionState({ pdf_studio_enabled: 1, pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } }), 'disabled');
	assert.equal(collectionActionState({ pdf_studio_enabled: null, pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } }), 'disabled');

	for (const metadata of [null, undefined, '', 'nope', 42, []]) {
		assert.equal(collectionActionState(metadata), 'disabled', `${JSON.stringify(metadata)} is disabled`);
	}
});

test('S3: each withheld state carries its own localized explanation and the enabled state carries none', () => {
	assert.equal(collectionActionHintKey('enabled'), null);
	assert.equal(collectionActionHintKey('disabled'), 'interface.collection_disabled');
	assert.equal(collectionActionHintKey('unassigned'), 'interface.collection_unassigned');

	for (const key of ['interface.collection_disabled', 'interface.collection_unassigned']) {
		assert.ok(t('en-US', key).trim() !== '', `${key} has English copy`);
		assert.ok(t('es-MX', key).trim() !== '', `${key} has Spanish copy`);
		assert.notEqual(t('es-MX', key), t('en-US', key), `${key} is localized`);
	}
});

test('S3: the item interface reads the collection metadata reactively and disables both actions with an explanation', async () => {
	const component = await withStudioContext('../../src/interface/interface.vue');

	assert.match(component, /\buseCollection\b/, 'the host collections metadata is read through useCollection');
	assert.match(component, /collectionInfo\.value\?\.meta|\bcollectionInfo\b/, 'the collection meta object is the source of the rule');
	assert.match(component, /collectionActionState|collectionActionsAvailable/, 'the shared rule decides availability');
	assert.match(component, /collectionActionHintKey/, 'the explanation comes from the shared catalog');

	assert.match(component, /class="action-preview" :disabled="!ready \|\| !actionsAvailable \|\| loading"/);
	assert.match(component, /class="action-download" outlined :disabled="!ready \|\| !actionsAvailable \|\| loading"/);
	assert.match(component, /v-if="!ready" class="hint" role="status">\{\{ ui\('interface\.save_first'\) \}\}/, 'the unsaved hint still comes first');
	assert.match(component, /v-else-if="unavailableHint" class="hint" role="status">\{\{ unavailableHint \}\}/, 'the localized explanation is shown where the actions are disabled');
	assert.doesNotMatch(component, /interface\.collection_disabled|interface\.collection_unassigned/, 'the component uses the shared hint key instead of hardcoding catalog keys');
});

test('S3: the item handlers refuse to run while the collection is disabled or unassigned', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /if \(!ready\.value \|\| !actionsAvailable\.value \|\| loading\.value\) return;/, 'the run handler re-checks availability');
	assert.match(component, /function downloadPreview\(\): void \{[\s\S]*?if \(url === '' \|\| !actionsAvailable\.value\) return;/, 'the dialog download re-checks availability');
	assert.match(component, /class="preview-download"[\s\S]*?:disabled="!previewUrl \|\| !actionsAvailable"/);
});

test('S3: existing preview controls keep their own disabled conditions', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(component, /:disabled="!canGoPrev"/);
	assert.match(component, /:disabled="!canGoNext"/);
	assert.match(component, /:disabled="!hasDocument \|\| !canZoomOut"/);
	assert.match(component, /:disabled="!hasDocument \|\| !canZoomIn"/);
	assert.match(component, /<v-radio\s+class="fit-button fit-width"[^>]*:disabled="!hasDocument"/);
	assert.match(component, /<v-radio\s+class="fit-button fit-page zoom-fit"[^>]*:disabled="!hasDocument"/);
	assert.match(component, /class="rotate-page"[\s\S]*?:disabled="!hasDocument"/);
	assert.doesNotMatch(component, /:disabled="!hasDocument \|\| !actionsAvailable"/, 'the preview toolbar is not gated on the collection toggle');
});

test('S3: the interface still never writes metadata or reads the readiness gate', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.doesNotMatch(component, /pdf_studio_enabled|pdf_studio_template_ref/, 'the field keys stay in the shared rule');
	assert.doesNotMatch(component, /\bpatch\b/i, 'the item interface never writes collection configuration');
	assert.doesNotMatch(component, /readiness|isReady\(/i, 'the interface never reads the readiness gate itself');
});
