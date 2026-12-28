import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	COLLECTION_TEMPLATE_FIELD,
	COLLECTION_TEMPLATE_INTERFACE,
	SYSTEM_SCHEMA,
} from '../../src/shared/schema/definition.ts';

test('S1: the assignment uses the native item dropdown over pdf_templates and the bundle registers none of its own', async () => {
	const field = SYSTEM_SCHEMA[0].fields.find((entry) => entry.field === COLLECTION_TEMPLATE_FIELD);

	assert.equal(COLLECTION_TEMPLATE_FIELD, 'pdf_studio_template_ref');
	assert.equal(COLLECTION_TEMPLATE_INTERFACE, 'collection-item-dropdown');
	assert.equal(field.type, 'json');
	assert.equal(field.interface, COLLECTION_TEMPLATE_INTERFACE);
	assert.deepEqual(field.options, {
		selectedCollection: 'pdf_templates',
		template: '{{name}}',
		filter: { _or: [{ archived: { _eq: false } }, { archived: { _null: true } }] },
	});

	const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

	assert.equal(manifest['directus:extension'].entries.some((entry) => entry.name === 'collection-template'), false);
});
