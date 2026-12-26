import test from 'node:test';
import assert from 'node:assert/strict';

import { registerCollectionTemplateGuard } from '../../src/hook/collection-template.ts';
import { runInitialization } from '../../src/shared/schema/initialize.ts';
import { resetReadiness } from '../../src/shared/readiness.ts';
import { collectionTemplateId } from '../../src/shared/template-assignment.ts';

const OLD = 'pdf_studio_template';
const NEW = 'pdf_studio_template_ref';
const ref = (key) => ({ key, collection: 'pdf_templates' });

/** Directus 12 emits `collections.update` with the flat `meta` object it is about to write. */
function save(payload) {
	const handlers = new Map();

	registerCollectionTemplateGuard({ filter: (event, handler) => handlers.set(event, handler) });
	assert.deepEqual([...handlers.keys()], ['collections.update']);

	return handlers.get('collections.update')(payload);
}

test('S18: saving the PDF Template field, a template or empty, mirrors it to the old value in the same write', async () => {
	const stored = { [OLD]: 7, [NEW]: null, pdf_studio_enabled: true };

	for (const [value, assigned] of [[null, null], [ref(9), 9]]) {
		const written = await save({ [NEW]: value });

		assert.deepEqual(written, { [NEW]: value, [OLD]: assigned });
		assert.equal(collectionTemplateId({ ...stored, ...written }), assigned);
	}
});

test('S18: a save without the PDF Template field keeps the old value', async () => {
	for (const payload of [{ pdf_studio_enabled: false }, { note: null }, {}, { [NEW]: undefined }]) {
		assert.deepEqual(await save({ ...payload }), payload);
	}

	assert.equal(collectionTemplateId({ [OLD]: 7, [NEW]: null, ...(await save({ note: 'x' })) }), 7);
});

test('S18: a failed migration logs what an administrator can do', async () => {
	const errors = [];

	resetReadiness();
	await runInitialization(
		{
			async readSnapshot() {
				return { collections: {}, relations: [] };
			},
			async ensureThemeDeleteRestricted() {},
			async ensureTranslations() {
				return 0;
			},
			async migrateOptimizePasses() {
				return 0;
			},
			async migrateCollectionTemplates() {
				throw new Error('write refused');
			},
		},
		{ desired: [], logger: { info() {}, error: (message) => errors.push(message) } },
	);
	resetReadiness();

	assert.deepEqual(errors, [
		'[pdf-studio] template assignment migration failed; collections keep using their old template, although the PDF Template field looks empty, until it is saved. Choosing a template, or saving it empty, replaces the old one for good. The next start tries again: write refused',
	]);
});
