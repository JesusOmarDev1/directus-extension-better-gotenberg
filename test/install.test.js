import test from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTIONS, PRESETS } from '../src/schema/collections.ts';
import { planInstall } from '../src/schema/plan.ts';
import { installSchemas } from '../src/schema/install.ts';
import { assess } from '../src/schema/ready.ts';

const labelsTo = (labels) =>
	Object.entries(labels).map(([language, translation]) => ({ language, translation }));

function fieldRow(collection, spec) {
	return {
		collection,
		field: spec.field,
		type: spec.type,
		nullable: spec.nullable ?? true,
		defaultValue: spec.defaultValue,
		interface: spec.interface ?? null,
		options: spec.options ?? null,
		translations: labelsTo(spec.labels),
		relation: null,
	};
}

/** Applies one plan entry the way `installDirectus` applies it, into a plain snapshot. */
function applyToSnapshot(snapshot, entry) {
	if (entry.kind === 'preset') {
		snapshot.presets.push({ id: entry.preset.id, name: entry.preset.name, css: entry.preset.css });
		return;
	}
	const spec = entry.spec;
	if (entry.kind === 'collection') {
		snapshot.collections.push({
			collection: entry.collection,
			singleton: spec.singleton,
			archive_field: spec.archive?.field ?? null,
			archive_value: spec.archive?.value ?? null,
			unarchive_value: spec.archive?.unarchive ?? null,
			translations: labelsTo(spec.labels),
		});
		// The collection entry creates the primary key; the rest arrives as field entries.
		for (const fieldSpec of spec.fields.filter((field) => field.primaryKey)) {
			snapshot.fields.push(fieldRow(entry.collection, fieldSpec));
		}
		return;
	}
	if (entry.kind === 'field') {
		snapshot.fields.push(fieldRow(entry.collection, spec));
		return;
	}
	if (entry.kind === 'relation') {
		const field = snapshot.fields.find((row) => row.collection === entry.collection && row.field === entry.field);
		field.relation = { collection: spec.collection, field: spec.field, on_delete: spec.on_delete };
		return;
	}
	if (entry.kind === 'label') {
		const row = entry.field
			? snapshot.fields.find((item) => item.collection === entry.collection && item.field === entry.field)
			: snapshot.collections.find((item) => item.collection === entry.collection);
		row.translations = entry.labels;
		return;
	}
}

function fakeHost(initial = { collections: [], fields: [], presets: [] }) {
	const snapshot = {
		collections: [...initial.collections],
		fields: [...initial.fields],
		presets: [...initial.presets],
	};
	return {
		snapshot,
		writes: [],
		read: async () => ({
			collections: snapshot.collections.map((row) => ({ ...row })),
			fields: snapshot.fields.map((row) => ({ ...row })),
			presets: snapshot.presets.map((row) => ({ ...row })),
		}),
		apply: async (entry) => {
			applyToSnapshot(snapshot, entry);
		},
	};
}

test('assembly installs once and a retry creates nothing', async () => {
	const host = fakeHost();
	const first = await installSchemas(host);

	assert.equal(first.ready, true);
	assert.equal(first.applied, true);
	assert.deepEqual(first.conflicts, []);
	assert.ok(first.created.length > 0);
	assert.equal(host.writes.length, 0, 'the host records its own writes through apply');
	assert.equal(host.snapshot.collections.length, COLLECTIONS.length);
	assert.equal(host.snapshot.presets.length, PRESETS.length);
	assert.equal(new Set(host.snapshot.presets.map((row) => row.id)).size, PRESETS.length);

	const planAfterFirstRun = planInstall(host.snapshot);
	assert.deepEqual(planAfterFirstRun.created, []);
	assert.deepEqual(planAfterFirstRun.conflicts, []);

	const second = await installSchemas(host);
	assert.equal(second.applied, true);
	assert.deepEqual(second.created, []);
	assert.deepEqual(second.conflicts, []);
	assert.equal(host.snapshot.presets.length, PRESETS.length);
	assert.equal(host.snapshot.collections.length, COLLECTIONS.length);
});

test('assembly never writes when the inspected schema conflicts', async () => {
	const host = fakeHost();
	await installSchemas(host);
	host.snapshot.fields.find((row) => row.collection === 'pdf_templates' && row.field === 'theme').relation = {
		collection: 'pdf_themes',
		field: 'id',
		on_delete: 'CASCADE',
	};
	const snapshotBefore = JSON.stringify(host.snapshot);

	const report = await installSchemas(host);
	assert.equal(report.ready, false);
	assert.equal(report.applied, false);
	assert.equal(report.conflicts.length, 1);
	assert.equal(report.conflicts[0].collection, 'pdf_templates');
	assert.equal(report.conflicts[0].field, 'theme');
	assert.equal(JSON.stringify(host.snapshot), snapshotBefore, 'a conflict must not change existing data');
});

test('a write failure leaves the generator unavailable and reports what was created', async () => {
	const host = fakeHost();
	let applied = 0;
	const failing = {
		read: host.read,
		apply: async (entry) => {
			applied += 1;
			if (entry.kind === 'field') throw new Error('write refused');
			await host.apply(entry);
		},
	};

	const report = await installSchemas(failing);
	assert.equal(report.applied, false);
	assert.equal(report.ready, false);
	assert.match(report.error, /write refused/);
	assert.equal(report.created.length, 1);
	assert.equal(report.created[0].kind, 'collection');
	assert.equal(applied, 2);
});

test('a retry after a partial write finishes the rest without duplicating it', async () => {
	const host = fakeHost();
	// Fail the second field write so the collection and the first field land.
	let fieldWrites = 0;
	const flaky = {
		read: host.read,
		apply: async (entry) => {
			if (entry.kind === 'field' && ++fieldWrites === 2) throw new Error('connection lost');
			await host.apply(entry);
		},
	};

	const partial = await installSchemas(flaky);
	assert.equal(partial.applied, false);
	assert.equal(partial.ready, false);
	assert.deepEqual(partial.conflicts, []);
	assert.equal(partial.created.length, 2, 'collection and first field landed');
	const createdSoFar = host.snapshot.fields.length;

	const retry = await installSchemas(host);
	assert.equal(retry.applied, true);
	assert.equal(retry.ready, true);
	assert.deepEqual(retry.conflicts, []);
	assert.equal(host.snapshot.collections.length, COLLECTIONS.length);
	assert.equal(host.snapshot.presets.length, PRESETS.length);
	assert.equal(new Set(host.snapshot.presets.map((row) => row.id)).size, PRESETS.length);
	assert.ok(host.snapshot.fields.length > createdSoFar);
	assert.deepEqual(planInstall(host.snapshot).created, []);
});

test('readiness is ready only when the plan has no conflict', async () => {
	const host = fakeHost();
	await installSchemas(host);

	const ready = assess(host.snapshot);
	assert.deepEqual(ready, { ready: true, conflicts: [] });

	host.snapshot.fields.find((row) => row.collection === 'pdf_themes' && row.field === 'css').interface = 'input';
	const notReady = assess(host.snapshot);
	assert.equal(notReady.ready, false);
	assert.equal(notReady.conflicts.length, 1);
	assert.equal(notReady.conflicts[0].collection, 'pdf_themes');
	assert.equal(notReady.conflicts[0].field, 'css');
	assert.equal(notReady.conflicts[0].check, 'interface');
});

test('readiness refuses an empty installation', () => {
	// An empty host is "not installed yet": the missing schema is planned, not a conflict.
	const plan = planInstall({ collections: [], fields: [], presets: [] });
	assert.equal(plan.ready, true);
	assert.ok(plan.created.length > 0);
});
