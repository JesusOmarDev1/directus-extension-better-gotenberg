import test from 'node:test';
import assert from 'node:assert/strict';

import { planSchema } from '../../src/shared/schema/plan.ts';
import { PDF_STUDIO_SCHEMA, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';

/** An install made by the release before the given template fields existed. */
function installedWithout(missing) {
	const collections = {};
	const relations = [];

	for (const definition of PDF_STUDIO_SCHEMA) {
		const fields = {};

		for (const field of definition.fields) {
			if (definition.collection === 'pdf_templates' && missing.includes(field.field)) continue;
			fields[field.field] = { searchable: true, hidden: false, readonly: false, required: false, nullable: true, unique: false, indexed: false, ...field, interface: field.interface ?? null, special: [...(field.special ?? [])] };
		}

		collections[definition.collection] = { singleton: definition.singleton, hasItems: true, fields, translations: definition.translations, sortField: definition.sortField };
		for (const relation of definition.relations ?? []) relations.push(relation);
	}

	return { collections, relations };
}

function assertAdditive(name, labels) {
	const plan = planSchema(installedWithout([name]), PDF_STUDIO_SCHEMA);
	const field = PDF_STUDIO_SCHEMA[0].fields.find((entry) => entry.field === name);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, []);
	assert.deepEqual(plan.seedItems, []);
	assert.deepEqual(plan.addFields.map((entry) => `${entry.collection}.${entry.definition.field}`), [`pdf_templates.${name}`]);
	assert.equal(field.nullable, true);
	assert.notEqual(field.required, true);
	assert.equal(field.searchable, false);
	assert.deepEqual(field.translations.map((entry) => [entry.language, entry.translation]), [['es-MX', labels[0]], ['en-US', labels[1]]]);

	const notes = TRANSLATION_STRINGS.filter((entry) => `$t:${entry.key}` === field.note);

	assert.deepEqual(notes.map((entry) => entry.language).sort(), ['en-US', 'es-MX']);
	assert.notEqual(notes[0].value, notes[1].value);
}

test('S3: an existing install gains the optional watermark field, with bilingual label and note', () => {
	assertAdditive('pdf_watermark', ['Marca de agua', 'Watermark']);
});

test('S4: an existing install gains the optional password field name, with bilingual label and note', () => {
	assertAdditive('pdf_password_field', ['Campo del registro con la contraseña', 'Record field holding the password']);
});
