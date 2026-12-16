/**
 * Schema initialization for PDF Studio.
 *
 * `planSchema` is pure and decides; `applyPlan` executes a plan through a
 * `SchemaPort`; `createDirectusPort` is the only implementation that talks to the
 * host. The operation and the endpoint never import this module: they read the
 * readiness gate from `../readiness.ts`.
 */
export { applyPlan } from './apply.ts';
export type { SchemaPort } from './apply.ts';
export { PDF_STUDIO_SCHEMA, THEME_SEEDS, TRANSLATION_STRINGS } from './definition.ts';
export { assertPresetSeeds, presetCssViolations } from './preset-css.ts';
export { createDirectusPort } from './directus.ts';
export type { InitializationContext } from './directus.ts';
export { initializeSchema, runInitialization } from './initialize.ts';
export type { InitializationLogger, InitializationOptions } from './initialize.ts';
export { describeConflicts, planSchema } from './plan.ts';
export type {
	CollectionSnapshot,
	DesiredCollection,
	DesiredField,
	DesiredRelation,
	DesiredSchema,
	FieldSnapshot,
	RelationSnapshot,
	SchemaConflict,
	SchemaPlan,
	SchemaSnapshot,
	ThemeSeed,
	TranslationSeed,
} from './types.ts';
