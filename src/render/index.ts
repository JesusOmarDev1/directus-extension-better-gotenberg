/**
 * PDF Studio template renderer.
 *
 * A pure module (its one package is `bignumber.js`, for exact decimals): `renderTemplate` turns a template string and one
 * record into HTML, and `validateTemplate` rejects an unusable template without
 * reading any record. Nothing here runs at import time.
 */
export { TemplateError, TEMPLATE_SYNTAX, TEMPLATE_VALUE } from './errors.ts';
export type { TemplateErrorCode, TemplatePosition } from './errors.ts';
export { compileTemplate, renderCompiledTemplate, renderTemplate, validateTemplate } from './render.ts';
export type { CompiledTemplate, ImageRequest, RenderOptions, TemplateRecord } from './render.ts';
export type { Choice, FieldChoices } from './badge.ts';
export { ACTIVE_ROW } from './translated.ts';
export { templateReads } from './reads.ts';
export type { TemplateReads } from './reads.ts';
