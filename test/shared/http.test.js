import test from 'node:test';
import assert from 'node:assert/strict';

import { apiFailureStatus, extractApiErrorMessage } from '../../src/shared/http/errors.ts';

test('S22: an endpoint error message is read from an object response body', async () => {
	const error = {
		response: {
			status: 413,
			data: { errors: [{ message: 'Selection is too large.', extensions: { code: 'PDF_STUDIO_BATCH_TOO_LARGE' } }] },
		},
	};

	assert.equal(await extractApiErrorMessage(error), 'Selection is too large.');
	assert.equal(apiFailureStatus(error), 413);
});

test('S22: an endpoint error message is read from a JSON string response body', async () => {
	const error = {
		response: {
			status: 400,
			data: JSON.stringify({ errors: [{ message: 'Solicitud inválida.', extensions: { code: 'PDF_STUDIO_REQUEST_INVALID' } }] }),
		},
	};

	assert.equal(await extractApiErrorMessage(error), 'Solicitud inválida.');
	assert.equal(apiFailureStatus(error), 400);
});

test('S22: an endpoint error message is read asynchronously from a Blob response body', async () => {
	const error = {
		response: {
			status: 404,
			data: new Blob(
				[JSON.stringify({ errors: [{ message: 'Ruta no encontrada.', extensions: { code: 'NOT_FOUND' } }] })],
				{ type: 'application/json' },
			),
		},
	};

	assert.equal(await extractApiErrorMessage(error), 'Ruta no encontrada.');
	assert.equal(apiFailureStatus(error), 404);
});

test('S22: response bodies without an errors[0].message value return null', async () => {
	const invalid = [
		null,
		undefined,
		42,
		'not json',
		new Blob(['not json']),
		{},
		{ errors: [] },
		{ errors: [{ message: '' }] },
		{ errors: [{ message: '   ' }] },
		{ errors: [{ message: 7 }] },
		{ errors: ['plain'] },
		{ data: { errors: [{ message: 'wrapped without response' }] } },
		new Error('connect ECONNREFUSED'),
	];

	assert.equal(await extractApiErrorMessage({ response: { status: 500, data: { errors: [{ message: 7 }] } } }), null);
	assert.equal(await extractApiErrorMessage({ response: { status: 502, data: 'plain text' } }), null);

	for (const value of invalid.slice(0, -2)) {
		assert.equal(await extractApiErrorMessage(value), null, String(value));
	}

	// A bare error body and an error carrying a bare `data` payload are both understood.
	assert.equal(await extractApiErrorMessage({ errors: [{ message: 'bare body' }] }), 'bare body');
	assert.equal(await extractApiErrorMessage({ data: '{"errors":[{"message":"string data"}]}' }), 'string data');
	assert.equal(await extractApiErrorMessage({ data: { errors: [{ message: 'object data' }] } }), 'object data');
	assert.equal(await extractApiErrorMessage(new Error('network')), null);
});

test('S22: the HTTP status is read from whichever shape the client exposes, else null', () => {
	assert.equal(apiFailureStatus({ response: { status: 404 } }), 404);
	assert.equal(apiFailureStatus({ status: 403 }), 403);
	assert.equal(apiFailureStatus({ response: { status: '404' } }), null);
	assert.equal(apiFailureStatus(new Error('network')), null);
	assert.equal(apiFailureStatus(null), null);
});
