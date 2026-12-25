import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** A component's source plus the composable it shares with the other surface. */
async function withStudioContext(component) {
	const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

	return (await read(component)) + (await read('../../src/shared/studio-context.ts'));
}

test('S3: the collection sidebar reads the collection metadata reactively and withholds merge and ZIP through canRun', async () => {
	const source = await withStudioContext('../../src/layout/pdf-sidebar.vue');

	assert.match(source, /\buseCollection\b/, 'the host collections metadata is read through useCollection');
	assert.match(source, /collectionInfo\.value\?\.meta|\bcollectionInfo\b/, 'the collection meta object is the source of the rule');
	assert.match(source, /collectionActionState|collectionActionsAvailable/, 'the shared rule decides availability');
	assert.match(source, /collectionActionHintKey/, 'the explanation comes from the shared catalog');
	assert.match(
		source,
		/function canRun\(output: CollectionDocumentOutput\): boolean \{\s*\n\s*if \(!actionsAvailable\.value\) return false;/,
		'the existing canRun guard withholds both downloads while the collection is unavailable',
	);
	assert.match(source, /:disabled="!canRun\('merged'\)"/, 'the merge/download button still asks canRun');
	assert.match(source, /:disabled="!canRun\('zip'\)"/, 'the ZIP button still asks canRun');
	assert.match(source, /function canRun\(output: CollectionDocumentOutput\): boolean \{[\s\S]*?if \(selectedIds\.value\.length === 0 \|\| overCeiling\.value\) return false;/, 'the existing selection and ceiling guards are preserved');
});

test('S3: the sidebar shows the localized explanation for the withheld actions', async () => {
	const source = await withStudioContext('../../src/layout/pdf-sidebar.vue');

	assert.match(source, /<p v-if="unavailableHint" class="pdf-hint" role="status">\{\{ unavailableHint \}\}<\/p>/);
	assert.doesNotMatch(source, /interface\.collection_disabled|interface\.collection_unassigned/, 'the component uses the shared hint key instead of hardcoding catalog keys');
	assert.match(source, /const unavailableHint = computed\(\(\) => \{[\s\S]*?collectionActionHintKey\(actionState\.value\)/);
});

test('S3: the sidebar stays visible and the advanced settings keep working for a disabled collection', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(
		source,
		/const visible = computed\(\(\) => typeof props\.collection === 'string' && props\.collection !== '' && !props\.collection\.startsWith\('directus_'\)\);/,
		'the section still renders so the advanced settings stay reachable',
	);
	assert.ok(
		source.indexOf('v-if="unavailableHint"') < source.indexOf('<details class="pdf-advanced"'),
		'the availability explanation sits with the download actions, not inside the advanced panel',
	);
	assert.match(source, /const advancedSaveAllowed = computed\(\(\) => canSaveAdvancedSettings\(\{/);
	assert.doesNotMatch(source, /if \(!actionsAvailable\.value\) return;[\s\S]{0,80}(loadAdvanced|saveAdvanced)/, 'the advanced settings are not gated on the collection toggle');
	assert.doesNotMatch(source, /function canSaveAdvancedSettings|advancedAvailable\.value = false;[\s\S]{0,40}actionsAvailable/, 'the advanced panel availability keeps its own source');
});

test('S3: the sidebar keeps the field keys in the shared rule and writes no collection metadata', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.doesNotMatch(source, /pdf_studio_enabled|pdf_studio_template/, 'the field keys stay in the shared rule');
	assert.doesNotMatch(source, /\bpatch\b/i, 'the sidebar never writes collection configuration');
});
