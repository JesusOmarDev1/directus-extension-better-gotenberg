/**
 * The shapes the generation pipeline depends on.
 *
 * The pipeline never imports Directus: it reads through `DataPort`, converts through
 * `HttpPort` and returns bytes. `./directus.ts` is the only module that narrows a
 * host context into `DataPort`, and every read it makes carries the request
 * accountability (S7).
 */

/** One `pdf_templates` row, narrowed to what generation uses. */
import type { FieldChoices, TemplateReads } from '../render/index.ts';

export type TemplateRow = {
	id: string | number;
	html: string | null;
	/** Optional header markup with the same syntax as the body (S10). */
	header_html: string | null;
	/** Optional footer markup with the same syntax as the body (S10). */
	footer_html: string | null;
	css: string | null;
	theme: string | number | null;
	/** Optional template logo, a native Directus Files UUID (S1, S2). */
	logo: string | null;
	/** Tagged PDF, off unless true (S29). */
	pdf_tagged?: boolean | null;
	/** Outline from the headings; implies tagging (S29). */
	pdf_bookmarks?: boolean | null;
	/** Language tag of the document; empty means none (S29). */
	pdf_language?: string | null;
	/** IANA zone timestamps are printed in; empty means UTC (S8). */
	pdf_timezone?: string | null;
	/** Text stamped on every page, with the body syntax; empty means none (S3). */
	pdf_watermark?: string | null;
	/** Name of the record field whose value encrypts the PDF; empty means none (S4). */
	pdf_password_field?: string | null;
	/** The template's own password, decrypted; empty means none (S8). */
	pdf_password?: string | null;
	/** Set when a password is stored and the host cannot decrypt it (S8). */
	pdf_password_unreadable?: true;
};

/** One `pdf_themes` row, narrowed to what generation uses. */
export type ThemeRow = {
	id: string | number;
	name: string | null;
	css: string | null;
};

import type { OptimizePasses } from '../shared/passes.ts';

/** The `pdf_settings` singleton, narrowed to what generation uses. */
export type SettingsRow = {
	gotenberg_url: string | null;
	filename_prefix: string | null;
	batch_size: number | null;
	timeout_seconds: number | null;
	/** `gray` converts every color of the output to grayscale; `color` keeps it (S33). */
	color_mode?: 'color' | 'gray' | null;
	/** Lossless optimization stage on the engine output (S33). */
	optimize?: boolean | null;
	/** The optimizer's five lossless passes; absent passes mean true (S33). */
	optimize_passes?: OptimizePasses | string[] | null;
	/** Set when the stored passes could not be read, so every pass runs (S19). */
	unreadable_passes?: true;
	/** The MCP server switch; absent means off (S3). */
	mcp_enabled?: true;
};

/** What the requester can read of the templates and themes (S9). */
export type TemplateListing = {
	templates: {
		id: string | number;
		name: string | null;
		language: string | null;
		theme: { id: string | number; name: string | null } | null;
		/** Collections assigned to it; absent when the requester cannot read collection configuration. */
		collections?: string[];
	}[];
	themes: { id: string | number; name: string | null }[];
};

/** A Directus translations field a template reads through, as the schema describes it. */
export type TranslationField = {
	/** Field names from the record to the translations field. */
	path: string[];
	/** The junction field that names the language. */
	field: string;
	/** The languages collection, and its primary key. */
	collection: string;
	key: string;
};

/** A language the selector offers: the code `lang` takes, and the collection's name for it. */
export type Language = { code: string; name: string | null };

/** One record as the request accountability sees it. */
export type RecordRow = Record<string, unknown>;

/** One field the requester may read, as the schema and its metadata describe it. */
export type FieldInfo = {
	name: string;
	type: string;
	special: readonly string[];
	/** Decimal places of a numeric column. */
	scale: number | null;
	/** Whether the field offers choices to `{{label}}` and `{{badge}}`. */
	choices: boolean;
	primary: boolean;
	relation?: {
		/** `any` is many-to-any, which templates cannot follow. */
		kind: 'one' | 'many' | 'any';
		/** The related collection; the junction for a many-to-many. */
		collection: string;
		/** The field of the related collection that points back. */
		parentField?: string;
		/** The junction field that leads to the other side. */
		junctionField?: string;
	};
};

/**
 * The explicit template assignment a collection carries in its configuration (S1, S2).
 *
 * `unassigned` is a collection that was never given a template; `unreadable` is one
 * whose configuration could not be read with this request's accountability. The two
 * are kept apart because only the first one an administrator can fix by choosing a
 * template, and neither ever falls back to a template of the collection.
 */
export type TemplateAssignment =
	| { state: 'assigned'; templateId: string | number }
	| { state: 'unassigned' }
	| { state: 'unreadable' };

/**
 * One template logo file read under the requester's accountability (S2).
 *
 * The adapter enforces the hard byte bound while streaming and always closes the
 * stream; validation of the declared type and image signature happens in the logo
 * loader. `unreadable` covers a missing file and a read the requester may not make.
 */
export type LogoAsset =
	| { state: 'ok'; bytes: Uint8Array; type: string | null }
	| { state: 'unreadable' }
	| { state: 'too-large' };

/** A template image; `unprocessable` is a readable file Directus could not resize. */
export type ImageAsset = LogoAsset | { state: 'unprocessable' };

/** The box of an image marker, in CSS pixels. */
export type ImageSize = { width: number | null; height: number | null };

/**
 * Everything the pipeline reads. User data goes through the requesting user's
 * accountability, so "not readable" is expressed as `null` and never as a system read
 * or a silently empty field. The configuration reads are the exception:
 * `readSettings` (`pdf_settings`), `readCollectionTemplate` (the collection's assigned
 * template id, nothing else) and, inside `readTemplateById`, the template's
 * `pdf_password_field`, `pdf_watermark` and `pdf_password`.
 */
export type DataPort = {
	readSettings(): Promise<SettingsRow | null>;
	/** Always under the requester's accountability; what is forbidden is absent. */
	listTemplates(): Promise<TemplateListing>;
	/**
	 * The collection's explicit template assignment, read as administrator-owned
	 * configuration: the assigned id is returned, never the rest of the metadata.
	 */
	readCollectionTemplate(collection: string): Promise<TemplateAssignment>;
	readTemplateById(id: string | number): Promise<TemplateRow | null>;
	readThemeById(id: string | number): Promise<ThemeRow | null>;
	/** The fields the requester may read; `null` when none is, or the collection does not exist. */
	describeFields(collection: string): Promise<FieldInfo[] | null>;
	/** The id of the first record the requester can read, or `null`. */
	firstRecordId(collection: string): Promise<string | null>;
	/**
	 * The template logo, always under the requester's accountability (S2, S7). A system
	 * or null-accountability read is refused, never used as a fallback.
	 */
	readLogoById(id: string | number): Promise<LogoAsset>;
	/** A template image resized for its box, always under the requester's accountability (S12). */
	readImageById(id: string, size: ImageSize): Promise<ImageAsset>;
	/**
	 * The choices of the `{{label}}` and `{{badge}}` fields, by their dotted path, with
	 * `$t:` texts in `language`; always under the requester's accountability (S14). A field
	 * whose metadata cannot be read has no entry.
	 */
	readChoices(collection: string, paths: readonly (readonly string[])[], languages: readonly string[]): Promise<ReadonlyMap<string, FieldChoices>>;
	/** The rows of a languages collection the requester can read, none when it cannot be read. */
	readLanguages(collection: string, key: string): Promise<Language[]>;
	/** The translations fields the paths read a member of, from the schema alone (S15). */
	readTranslations(collection: string, paths: readonly (readonly string[])[]): Promise<readonly TranslationField[]>;
	/**
	 * One entry per id, in the same order, `null` where the record is not readable.
	 * `reads` is what the template takes from a record; absent means one relation hop.
	 */
	readRecords(collection: string, ids: readonly string[], reads?: TemplateReads): Promise<readonly (RecordRow | null)[]>;
};

/** The deliverable of one endpoint response. */
export type GenerateResult = {
	bytes: Uint8Array;
	/** The operator facing name, never the internal entry name. */
	filename: string;
	contentType: string;
	count: number;
	/** Set when the template names a password field. */
	protected?: true;
	/** Set when the optimizer ran every pass because the stored passes could not be read. */
	unreadablePasses?: true;
};
