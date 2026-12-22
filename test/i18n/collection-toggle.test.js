import test from 'node:test';
import assert from 'node:assert/strict';

import { enUS, esMX, t } from '../../src/shared/i18n/index.ts';

const KEYS = ['interface.collection_disabled', 'interface.collection_unassigned'];

test('S3: the collection toggle explanations are catalogued in both locales', () => {
	for (const key of KEYS) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		assert.ok(enUS[key].trim() !== '', `${key} has English copy`);
		assert.ok(esMX[key].trim() !== '', `${key} has Spanish copy`);
		assert.notEqual(t('es-MX', key), t('en-US', key), `${key} is translated`);
		assert.equal(t('fr-FR', key), t('en-US', key), `${key} falls back to en-US`);
		assert.equal(t(null, key), t('en-US', key), `${key} falls back to en-US without a locale`);
		assert.equal(/\{\w+\}/.test(enUS[key]), false, `${key} carries no unsupported parameter`);
		assert.equal(/\{\w+\}/.test(esMX[key]), false, `${key} carries no unsupported parameter`);
	}
});

test('S3: the disabled explanation names the collection configuration path in the caller language', () => {
	assert.equal(
		t('en-US', 'interface.collection_disabled'),
		'PDF Studio is turned off for this collection. An administrator can turn it on in the collection configuration (Collection Configuration → PDF Studio).',
	);
	assert.equal(
		t('es-MX', 'interface.collection_disabled'),
		'PDF Studio está desactivado para esta colección. Un administrador puede activarlo en la configuración de la colección (Configuración de Colección → PDF Studio).',
	);
	assert.equal(
		t('en-US', 'interface.collection_unassigned'),
		'This collection has no PDF Studio template assigned. An administrator must choose one in the collection configuration (PDF Template) before anything can be generated or downloaded.',
	);
	assert.equal(
		t('es-MX', 'interface.collection_unassigned'),
		'Esta colección no tiene ninguna plantilla de PDF Studio asignada. Un administrador debe elegir una en la configuración de la colección (Plantilla PDF) antes de poder generar o descargar algo.',
	);
});
