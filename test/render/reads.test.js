import test from 'node:test';
import assert from 'node:assert/strict';

import { compileTemplate, templateReads } from '../../src/render/index.ts';

const reads = (...sources) => {
	const { paths, lists } = templateReads(sources.map(compileTemplate));

	return { paths: paths.map((path) => path.join('.')), lists: lists.map((path) => path.join('.')) };
};

test('S2: values, conditions and both branches report the record paths they read', () => {
	assert.deepEqual(reads('{{ $a.b.c }}{{#if $d.e.f}}{{ $g }}{{else}}{{ $h.i.j }}{{/if}}<style>.x{color:{{ $k.l.m }}}</style>'), {
		paths: ['a.b.c', 'd.e.f', 'g', 'h.i.j', 'k.l.m'],
		lists: [],
	});
});

test('S3: @item paths are resolved against the loop path, root paths stay at the root', () => {
	assert.deepEqual(reads('{{#each $tags padTo=2}}{{ @item.tags_id.name }}{{ $order.number }}{{blank}}{{ $x.y.z }}{{else}}{{ $n }}{{/each}}'), {
		paths: ['tags', 'tags.tags_id.name', 'order.number', 'x.y.z', 'n'],
		lists: ['tags'],
	});
});

test('S4: an inner loop path and its @item resolve through the outer loop', () => {
	assert.deepEqual(reads('{{#each $lines}}{{#each @item.taxes}}{{ @item.rate }}{{/each}}{{ @item.name }}{{/each}}'), {
		paths: ['lines', 'lines.taxes', 'lines.taxes.rate', 'lines.name'],
		lists: ['lines', 'lines.taxes'],
	});
});

test('S2: several templates are merged without repeats', () => {
	assert.deepEqual(reads('{{ $a.b.c }}', '{{ $a.b.c }}{{ $d }}'), { paths: ['a.b.c', 'd'], lists: [] });
});
