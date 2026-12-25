import test from 'node:test';
import assert from 'node:assert/strict';

import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { fakeDataPort, fakeHttp } from './support.js';

const TEMPLATE = {
	id: 7,
	html: '{{#each $tags}}{{ @item.tags_id.name }}{{/each}}',
	header_html: '<p>{{ $customer.address.city }}</p>',
	footer_html: '<p>{{ $owner.team.name }}</p>',
	pdf_watermark: '{{ $state.label.text }}',
	theme: 3,
};

const RECORD = {
	id: 'r1',
	tags: [{ tags_id: { name: 'urgent' } }],
	customer: { address: { city: 'Lima' } },
	owner: { team: { name: 'A' } },
	state: { label: { text: 'DRAFT' } },
};

function port() {
	const data = fakeDataPort({
		templatesForCollection: [TEMPLATE],
		themesById: { 3: { id: 3, name: 'T', css: '' } },
		records: [RECORD],
	});
	const seen = [];
	const read = data.readRecords;

	data.readRecords = (collection, ids, reads) => {
		seen.push(reads.paths.map((path) => path.join('.')));
		return read(collection, ids);
	};

	return { data, seen };
}

test('S2: a PDF run asks for the paths of body, header, footer and watermark', async () => {
	const { data, seen } = port();

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http: fakeHttp().http });

	assert.deepEqual(seen, [['tags', 'tags.tags_id.name', 'customer.address.city', 'owner.team.name', 'state.label.text']]);
});

test('S2: the HTML preview asks for the paths it renders, without the watermark', async () => {
	const { data, seen } = port();

	const html = await previewHtml({ collection: 'invoices', id: 'r1' }, data);

	assert.match(html, /urgent/);
	assert.deepEqual(seen, [['tags', 'tags.tags_id.name', 'customer.address.city', 'owner.team.name']]);
});
