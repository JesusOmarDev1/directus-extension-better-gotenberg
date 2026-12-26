import test from 'node:test';
import assert from 'node:assert/strict';

import { rasterizePage } from '../../src/generate/raster.ts';

/** One page painted over `fills` times: cheap to send, slow to draw. */
function pdf(fills) {
	const draw = '0 0 595 842 re f\n'.repeat(fills);
	const objects = [
		'<</Type/Catalog/Pages 2 0 R>>',
		'<</Type/Pages/Count 1/Kids[3 0 R]>>',
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R>>',
		`<</Length ${draw.length}>>stream\n${draw}\nendstream`,
	];
	let body = '%PDF-1.7\n';
	const offsets = objects.map((object, index) => {
		const at = body.length;

		body += `${index + 1} 0 obj\n${object}\nendobj\n`;

		return at;
	});
	const xref = body.length;

	body += `xref\n0 5\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;

	return new TextEncoder().encode(`${body}trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
}

test('S8: drawing a heavy page does not block the event loop', async () => {
	let ticks = 0;
	const timer = setInterval(() => (ticks += 1), 20);

	try {
		const { pages, png } = await rasterizePage(pdf(2000), 1);

		assert.equal(pages, 1);
		assert.equal(png.subarray(1, 4).toString(), 'PNG');
		assert.ok(ticks >= 5, `${ticks} ticks`);
	} finally {
		clearInterval(timer);
	}
});

test('S8: drawing stops at its time limit and when the client disconnects', async () => {
	await assert.rejects(() => rasterizePage(pdf(20_000), 1, { timeoutMs: 100 }), /not drawn within/);

	const controller = new AbortController();

	setTimeout(() => controller.abort(), 100);
	await assert.rejects(() => rasterizePage(pdf(20_000), 1, { signal: controller.signal }), { name: 'AbortError' });
});
