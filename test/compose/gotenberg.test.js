import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** S1: the compose file ships a hardened Gotenberg. Line endings are irrelevant here. */
const compose = (await readFile(new URL('../../docker-compose.yml', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const service = compose.slice(compose.indexOf('\n  gotenberg:\n'), compose.indexOf('\nvolumes:\n'));

test('S1: Gotenberg denies private IPs, turns off download-from and webhooks, and sets limits', () => {
	for (const flag of [
		'--chromium-deny-private-ips',
		'--chromium-disable-javascript',
		'--api-disable-download-from',
		'--webhook-disable',
		'--api-body-limit=200MB',
		'--chromium-max-queue-size=32',
		'--chromium-max-memory=1500MB',
	]) {
		assert.ok(service.includes(`\n      - ${flag}\n`), flag);
	}
});

test('S1: Gotenberg has a /health healthcheck', () => {
	assert.match(service, /healthcheck:\s+test: \['CMD', 'curl', '-fsS', 'http:\/\/localhost:3000\/health'\]/);
});

test('S1: stages stay enabled', () => {
	assert.doesNotMatch(compose, /pdf-disable-stages|PDF_DISABLE_STAGES/i);
});
