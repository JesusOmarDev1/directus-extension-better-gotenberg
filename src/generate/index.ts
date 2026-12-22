/**
 * PDF Studio generation pipeline.
 *
 * Used by the endpoint entry (L8): resolve the template, read the records and the
 * theme with the caller's accountability, render, convert through Gotenberg and hand
 * back one deliverable — a PDF, a merged PDF, or a ZIP of separate PDFs. Nothing here
 * uploads, deletes or persists anything.
 */
export { composeDocument } from './document.ts';
export type { ComposedDocument, ComposeInput, DocumentAsset } from './document.ts';
export { FONTS_DIRECTORY, FONTS_STYLESHEET, familyNameOf, fontsStylesheet, loadFonts } from './fonts.ts';
export { loadLogo } from './logo.ts';
export type { LoadedLogo, LogoContentType } from './logo.ts';
export type { FontContentType, FontFile, FsEntry, FsPort, LoadFontsOptions } from './fonts.ts';
export { FONTS_DIRECTORY_ENV, createFontsSource, fontsDirectory, nodeFsPort } from './fonts-node.ts';
export { createDataPort } from './directus.ts';
export type { DataContext } from './directus.ts';
export {
	DEFAULT_TIMEOUT_SECONDS,
	convertHtml,
	mergePdfs,
	requestTimeoutMs,
	resolveBaseUrl,
} from './gotenberg.ts';
export type { ConvertInput, HttpPort, HttpRequest, HttpResponse, MergeInput } from './gotenberg.ts';
export { createHttpPort } from './http.ts';
export type { FetchLike } from './http.ts';
export { documentFilename, internalName, readableSuffix, sanitizeSegment } from './naming.ts';
export type { ContentType, FilenameInput } from './naming.ts';
export { generate } from './pipeline.ts';
export type { FontsDependencies, GenerateDependencies, GenerateRequest } from './pipeline.ts';
export { loadTemplate, loadTheme } from './template.ts';
export type { LoadedTemplate, LoadTemplateInput } from './template.ts';
export type { DataPort, GenerateResult, LogoAsset, RecordRow, SettingsRow, TemplateRow, ThemeRow } from './types.ts';
export { createZip } from './zip.ts';
export type { ZipEntry } from './zip.ts';
