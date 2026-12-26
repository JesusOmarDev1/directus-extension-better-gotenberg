import { markFailed, markReady } from '../readiness.ts';
import { applyPlan } from './apply.ts';
import { PDF_STUDIO_SCHEMA, SYSTEM_SCHEMA, TRANSLATION_STRINGS } from './definition.ts';
import { createDirectusPort } from './directus.ts';
import { describeConflicts, planSchema } from './plan.ts';
import type { SchemaPort } from './apply.ts';
import type { InitializationContext } from './directus.ts';
import type { DesiredSchema, SchemaPlan } from './types.ts';

/**
 * The initialization pass.
 *
 * It runs from the hook on every start, and it is safe to run again: a matching
 * schema plans no writes, so a restart changes nothing. Every failure ends in the
 * readiness gate instead of an exception, because a schema problem must never stop
 * Directus from starting.
 */

const PREFIX = '[pdf-studio]';

export type InitializationLogger = {
	info(message: string): void;
	error(message: string): void;
};

export type InitializationOptions = {
	logger?: InitializationLogger;
	/** Overridable so a test can plan a smaller definition. */
	desired?: DesiredSchema;
};

/** Builds the Directus port and runs one initialization pass. */
export async function initializeSchema(context: InitializationContext): Promise<void> {
	await runInitialization(createDirectusPort(context), { logger: context.logger });
}

/**
 * One pass over a port: snapshot, plan, apply, and the readiness transition.
 * Never throws — an error is recorded as the failure text and logged once.
 */
export async function runInitialization(port: SchemaPort, options: InitializationOptions = {}): Promise<void> {
	const { logger } = options;

	try {
		// The owned schema and the bundle's part of Directus's own collection metadata
		// are planned together: the readiness gate covers both, and a conflict in either
		// still writes nothing (S1).
		const desired = options.desired ?? [...PDF_STUDIO_SCHEMA, ...SYSTEM_SCHEMA];
		const snapshot = await port.readSnapshot(desired);
		const plan = planSchema(snapshot, desired);

		if (plan.conflicts.length > 0) {
			const detail = describeConflicts(plan.conflicts);

			markFailed(detail);
			logger?.error(`${PREFIX} ${detail} Nothing was written.`);
			return;
		}

		await applyPlan(plan, port);
		await port.ensureThemeDeleteRestricted();
		const renamed = await port.ensureTranslations(TRANSLATION_STRINGS);
		const migrated = await port.migrateOptimizePasses();
		markReady();
		if (migrated) logger?.info(`${PREFIX} stored the optimization passes of ${migrated} settings row(s) as a list.`);
		if (renamed) logger?.info(`${PREFIX} renamed ${renamed} translation label(s).`);
		logger?.info(`${PREFIX} schema ready: ${summarize(plan)}.`);
	} catch (error) {
		const detail = errorText(error);

		markFailed(detail);
		logger?.error(`${PREFIX} schema initialization failed: ${detail}`);
	}
}

/** Names each seeded collection with its own row count; no seed is mislabeled as a theme. */
function seedSummary(plan: SchemaPlan): string {
	if (plan.seedItems.length === 0) return '0 row(s)';

	return plan.seedItems
		.map((batch) => `${batch.rows.length} row(s) in ${batch.collection}`)
		.join(', ');
}

/** A plan with anything to do is logged, so a start that created nothing is obvious. */
function summarize(plan: SchemaPlan): string {
	const parts = [
		`created ${plan.createCollections.length} collection(s)`,
		`added ${plan.addFields.length} field(s)`,
		`updated ${plan.updateFields.length} field(s)`,
		`updated ${plan.updateCollections.length} collection(s)`,
		`created ${plan.createRelations.length} relation(s)`,
		`seeded ${seedSummary(plan)}`,
		`skipped ${plan.skip.collections.length} existing collection(s)`,
	];

	return parts.join(', ');
}

function errorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);

	return text.trim() === '' ? 'schema initialization failed without a message.' : text;
}
