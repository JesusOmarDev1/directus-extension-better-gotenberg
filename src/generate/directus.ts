import { narrowedPasses, unreadablePasses } from '../shared/passes.ts';
import { DEFAULT_IMAGE_PIXELS, IMAGE_DENSITY, MAX_IMAGE_BYTES, MAX_LOGO_BYTES } from '../shared/limits.ts';
import { collectionTemplateId } from '../shared/template-assignment.ts';
import type { Choice, FieldChoices, TemplateReads } from '../render/index.ts';
import type { DataPort, FieldInfo, ImageSize, LogoAsset, RecordRow, SettingsRow, TemplateAssignment, TemplateRow, TemplateListing, ThemeRow, TranslationField } from './types.ts';

/**
 * The only module that turns a host context into a `DataPort`.
 *
 * Every user data service it builds carries `accountability` from the request, so
 * template, theme, record and related-item reads are all permission checked by
 * Directus itself (S7). It reads nothing at import time and never falls back to a
 * system context.
 *
 * Two reads go through the collection services as system configuration: the
 * template's `pdf_password_field`, `pdf_watermark` and `pdf_password` (after the requester
 * has read the template itself), so a role's field permissions can never silently drop
 * protection or watermark, and the collection's template assignment key (`directus_collections.meta.pdf_studio_template_ref`, read through
 * `readCollectionTemplate`). The assignment is read as system because
 * `directus_collections` is only granted to app-access roles, so an API-only caller
 * with template, theme and record permissions would otherwise lose every request; the
 * read returns the assigned template id alone, never the rest of the collection
 * metadata. `pdf_settings` is read through `readSettings`.
 */

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema?: unknown };

type ItemsApi = {
	readByQuery(query: unknown): Promise<unknown[]>;
	readOne(key: unknown, query?: unknown): Promise<unknown>;
	readMany(keys: readonly unknown[], query?: unknown): Promise<unknown[]>;
};

/** The native collection configuration service: `meta.pdf_studio_template_ref` lives here (S1, S2). */
type CollectionsApi = {
	readOne(collection: string): Promise<unknown>;
};

/**
 * The parts of Directus 12.2 `AssetsService.getAsset` the logo read consumes.
 * Official contract: `getAsset(id)` validates `directus_files` read access with the
 * service accountability and resolves `{ stream: Readable, file, stat }`; the caller
 * owns the stream and must close it. There is no HTTP `/assets` request on this path.
 */
type ReadableLike = AsyncIterable<unknown> & { destroy?: () => void };
type AssetResultLike = {
	stream?: ReadableLike | null;
	file?: unknown;
	stat?: unknown;
};
type AssetsApi = {
	getAsset(id: string, transformation?: { transformationParams: Record<string, unknown> }): Promise<AssetResultLike>;
};

/** The native field service: `readOne` answers a field's `meta` to a user who may read it. */
type FieldsApi = {
	readOne(collection: string, field: string): Promise<unknown>;
};

type ServicesLike = {
	FieldsService?: new (options: ServiceOptions) => FieldsApi;
	ItemsService: new (collection: string, options: ServiceOptions) => ItemsApi;
	CollectionsService: new (options: ServiceOptions) => CollectionsApi;
	AssetsService?: new (options: ServiceOptions) => AssetsApi;
};

type SchemaOverviewLike = {
	collections: Record<string, { primary: string; fields?: Record<string, { special?: string[] | null } | undefined> } | undefined>;
	relations: {
		collection: string;
		field: string;
		related_collection: string | null;
		meta?: { one_field?: string | null; junction_field?: string | null } | null;
	}[];
};

/** What the pipeline needs from the host context the entry receives. */
export type DataContext = {
	services: unknown;
	database: unknown;
	accountability: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
	/** The host logger; only failures the response does not explain are written to it. */
	logger?: unknown;
};

const TEMPLATES = 'pdf_templates';
const THEMES = 'pdf_themes';
const SETTINGS = 'pdf_settings';

export function createDataPort(context: DataContext): DataPort {
	const services = context.services as ServicesLike;
	let overview: SchemaOverviewLike | null = null;

	const schema = async (): Promise<SchemaOverviewLike> => {
		overview = overview ?? ((await context.getSchema()) as SchemaOverviewLike);

		return overview;
	};

	const items = async (collection: string): Promise<ItemsApi> =>
		new services.ItemsService(collection, {
			knex: context.database,
			accountability: context.accountability,
			schema: await schema(),
		});

	// A file is user data: the system port (`accountability: null`) and an absent identity
	// must never reach `AssetsService`, which would otherwise read as the system user (S7).
	// There is no HTTP /assets fallback. Errors are thrown to the caller.
	const readAsset = async (
		id: string | number,
		maxBytes: number,
		transformation?: { transformationParams: Record<string, unknown> },
	): Promise<LogoAsset> => {
		const accountability = context.accountability;

		if (accountability === null || accountability === undefined) return { state: 'unreadable' };
		if (typeof services.AssetsService !== 'function') return { state: 'unreadable' };

		const assets = new services.AssetsService({ knex: context.database, accountability, schema: await schema() });
		const asset = await assets.getAsset(String(id).trim(), transformation);
		const stream = asset?.stream;

		if (stream === null || stream === undefined) return { state: 'unreadable' };

		const bytes = await readCapped(stream, maxBytes);

		if (bytes === null) return { state: 'too-large' };

		const file = asset.file;
		const type = file !== null && typeof file === 'object' && typeof (file as { type?: unknown }).type === 'string'
			? (file as { type: string }).type
			: null;

		return { state: 'ok', bytes, type };
	};

	const warn = (message: string, error: unknown): void => {
		const logger = context.logger as { warn?: (message: string) => void } | undefined;

		logger?.warn?.(`[pdf-studio] ${message}: ${error instanceof Error ? error.message : String(error)}`);
	};

	/** `$t:` texts from `directus_translations`: each language in order, then en-US, else `null`. */
	const translate = async (choices: Choice[], languages: readonly string[]): Promise<void> => {
		const keyed = choices.flatMap((choice) => (choice.text?.startsWith('$t:') ? [{ choice, name: choice.text.slice(3) }] : []));

		if (keyed.length === 0) return;

		let rows: Record<string, unknown>[] = [];

		try {
			rows = (await (await items('directus_translations')).readByQuery({
				filter: {
					key: { _in: [...new Set(keyed.map(({ name }) => name))] },
					language: { _in: [...new Set([...languages, 'en-US'])] },
				},
				fields: ['key', 'language', 'value'],
				limit: -1,
			})) as Record<string, unknown>[];
		} catch (error) {
			warn('the translations of choices cannot be read', error);
		}

		for (const { choice, name } of keyed) {
			const of = (tag: string) => rows.find(({ key: stored, language: its }) => stored === name && its === tag)?.value;

			choice.text = text([...languages, 'en-US'].map(of).find((value) => value !== undefined && value !== null));
		}
	};

	return {
		async readSettings(): Promise<SettingsRow | null> {
			const rows = await (await items(SETTINGS)).readByQuery({ limit: 1 });
			const row = rows[0];

			if (!row) return null;

			const record = row as Record<string, unknown>;

			return {
				gotenberg_url: text(record.gotenberg_url),
				filename_prefix: text(record.filename_prefix),
				batch_size: integer(record.batch_size),
				timeout_seconds: integer(record.timeout_seconds),
				color_mode: text(record.color_mode) as SettingsRow['color_mode'],
				optimize: booleanOrNull(record.optimize),
				optimize_passes: narrowedPasses(record.optimize_passes),
				// Narrowing turns an unreadable value into null, so that fact is kept beside it.
				...(unreadablePasses(record.optimize_passes) && { unreadable_passes: true as const }),
				...(record.mcp_enabled === true && { mcp_enabled: true as const }),
			};
		},

		async listTemplates(): Promise<TemplateListing> {
			// An absent identity would read as the system user (S7).
			if (context.accountability === null || context.accountability === undefined) return { templates: [], themes: [] };

			// `null` when the requester may not read the collection at all.
			const readAll = async (collection: string): Promise<Record<string, unknown>[] | null> => {
				try {
					return (await (await items(collection)).readByQuery({ fields: ['*'], limit: -1 })) as Record<string, unknown>[];
				} catch (error) {
					if (!isForbidden(error)) throw error;

					return null;
				}
			};
			const [templates, themes, collections] = await Promise.all([
				readAll(TEMPLATES),
				readAll(THEMES),
				readAll('directus_collections'),
			]);
			const named = (themes ?? []).map((row) => ({ id: row.id as number, name: text(row.name) }));
			// Archived rows leave the lists only: reading one by id still works (L15).
			const archived = new Set((themes ?? []).filter((row) => row.archived === true).map((row) => row.id));
			const assigned = collections?.map((row) => ({ name: String(row.collection), template: collectionTemplateId(row) }));

			return {
				templates: (templates ?? []).filter((row) => row.archived !== true).map((row) => {
					const theme = row.theme as number | null | undefined;

					return {
						id: row.id as number,
						name: text(row.name),
						language: text(row.pdf_language),
						theme: theme === null || theme === undefined
							? null
							: { id: theme, name: named.find(({ id }) => id === theme)?.name ?? null },
						...(assigned && {
							collections: assigned.filter(({ template }) => template === Number(row.id)).map(({ name }) => name),
						}),
					};
				}),
				themes: named.filter(({ id }) => !archived.has(id)),
			};
		},

		async readCollectionTemplate(collection): Promise<TemplateAssignment> {
			try {
				// System-scoped on purpose: this is the one administrator-owned configuration
				// key a request needs, exactly like pdf_settings. Only the assigned template
				// id leaves this function; the rest of the collection metadata is dropped.
				const row = await new services.CollectionsService({
					knex: context.database,
					accountability: null,
					schema: await schema(),
				}).readOne(collection);
				const meta = (row as { meta?: unknown } | null | undefined)?.meta;
				// A malformed value is never coerced into a template id: it is not an assignment.
				const id = collectionTemplateId(meta);

				return id === null ? { state: 'unassigned' } : { state: 'assigned', templateId: id };
			} catch {
				return { state: 'unreadable' };
			}
		},

		async readTemplateById(id): Promise<TemplateRow | null> {
			try {
				// The requester's read decides whether the template is available at all.
				const row = await (await items(TEMPLATES)).readOne(id);

				if (row === null || row === undefined) return null;

				// System-scoped on purpose: three administrator-owned settings of that template.
				// Only this scope gets the plain text of the encrypted `pdf_password`.
				const system = new services.ItemsService(TEMPLATES, {
					knex: context.database,
					accountability: null,
					schema: await schema(),
				});
				const configuration = (await system.readOne(id, {
					fields: ['pdf_password_field', 'pdf_watermark', 'pdf_password'],
				})) as Record<string, unknown>;
				const password = configuration.pdf_password;
				// Directus answers `null` both for no password and for one it cannot decrypt, so the
				// column itself is asked. With a record field the fixed password is never used.
				const unreadable = password === null
					&& !text(configuration.pdf_password_field)?.trim()
					&& (await system.readByQuery({
						filter: { _and: [{ id: { _eq: id } }, { pdf_password: { _nnull: true } }] },
						fields: ['id'],
						limit: 1,
					})).length > 0;

				// The requester's row holds the mask at most: it never supplies the password.
				const template = toTemplate({ ...(row as object), ...configuration, pdf_password: password ?? null });

				return template && { ...template, ...(unreadable && { pdf_password_unreadable: true as const }) };
			} catch {
				return null;
			}
		},

		async readLogoById(id): Promise<LogoAsset> {
			try {
				return await readAsset(id, MAX_LOGO_BYTES);
			} catch {
				return { state: 'unreadable' };
			}
		},

		async describeFields(collection) {
			// An absent identity would read as the system user (S7).
			if (context.accountability === null || context.accountability === undefined) return null;
			if (typeof services.FieldsService !== 'function') return null;

			const overview = await schema();
			const own = Object.hasOwn(overview.collections, collection) ? overview.collections[collection] : undefined;

			if (own === undefined) return null;

			const fields = new services.FieldsService({ knex: context.database, accountability: context.accountability, schema: overview });
			const read = await Promise.all(Object.entries(own.fields ?? {}).map(async ([name, column]): Promise<FieldInfo | null> => {
				try {
					// `readOne` checks the requester's permission on this very field.
					const field = (await fields.readOne(collection, name)) as {
						type?: string;
						schema?: { numeric_scale?: number | null } | null;
						meta?: { options?: { choices?: unknown } | null; display?: unknown } | null;
					};
					const relation = relationOf(overview, collection, name);

					return {
						name,
						type: field.type ?? 'unknown',
						special: column?.special ?? [],
						scale: field.schema?.numeric_scale ?? null,
						choices: Array.isArray(field.meta?.options?.choices) || field.meta?.display === 'labels',
						primary: name === own.primary,
						...(relation && { relation }),
					};
				} catch (error) {
					if (!isForbidden(error)) throw error;

					return null;
				}
			}));
			const readable = read.filter((field) => field !== null);

			return readable.length === 0 ? null : readable;
		},

		async firstRecordId(collection) {
			if (context.accountability === null || context.accountability === undefined) return null;

			const overview = await schema();
			const primary = Object.hasOwn(overview.collections, collection) ? overview.collections[collection]?.primary : undefined;

			if (primary === undefined) return null;

			try {
				const rows = (await (await items(collection)).readByQuery({ fields: [primary], sort: [primary], limit: 1 })) as RecordRow[];
				const id = rows[0]?.[primary];

				return id === undefined || id === null ? null : String(id);
			} catch (error) {
				if (!isForbidden(error)) throw error;

				return null;
			}
		},

		async readChoices(collection, paths, languages) {
			const found = new Map<string, FieldChoices>();
			const accountability = context.accountability;

			// Metadata is read for the requester, never as the system user (S14).
			if (accountability === null || accountability === undefined) return found;
			if (typeof services.FieldsService !== 'function') return found;

			const overviewForCollection = await schema();
			const fields = new services.FieldsService({ knex: context.database, accountability, schema: overviewForCollection });
			const read = new Map<string, Map<string, Choice> | null>();

			for (const path of paths) {
				const target = fieldAt(overviewForCollection, collection, path);

				if (target === null) continue;

				const name = `${target.collection}.${target.field}`;

				if (!read.has(name)) {
					try {
						read.set(name, choicesOf(await fields.readOne(target.collection, target.field)));
					} catch (error) {
						warn(`the choices of ${name} cannot be read`, error);
						read.set(name, null);
					}
				}

				const choices = read.get(name);

				if (choices) found.set(path.join('.'), choices);
			}

			await translate([...read.values()].flatMap((choices) => [...(choices?.values() ?? [])]), languages);

			return found;
		},

		async readTranslations(collection, paths) {
			return translationUses(await schema(), collection, paths).map(({ translation }) => translation);
		},

		async readLanguages(collection, key) {
			try {
				// Every readable field: a collection may have no `name`, or hide it.
				const rows = (await (await items(collection)).readByQuery({ fields: ['*'], limit: -1 })) as RecordRow[];

				return rows.map((row) => ({ code: String(row[key]), name: text(row.name) || null }));
			} catch (error) {
				warn(`the languages of ${collection} cannot be read`, error);

				return [];
			}
		},

		async readImageById(id, size) {
			try {
				return await readAsset(id, MAX_IMAGE_BYTES, imageTransformation(size));
			} catch (error) {
				// Directus checks access first and answers a missing file the same way; any
				// other failure comes after it, so telling it apart discloses nothing.
				if (isForbidden(error)) return { state: 'unreadable' };

				warn('an image cannot be read', error);

				return { state: 'unprocessable' };
			}
		},

		async readThemeById(id): Promise<ThemeRow | null> {
			try {
				const row = await (await items(THEMES)).readOne(id);

				return toTheme(row);
			} catch {
				return null;
			}
		},

		async readRecords(collection, ids, reads): Promise<readonly (RecordRow | null)[]> {
			if (ids.length === 0) return [];

			const overviewForCollection = await schema();
			const primary = overviewForCollection.collections[collection]?.primary ?? 'id';
			const service = await items(collection);
			// No read access to the records is the same refusal as unreadable ids (S11).
			const read = async (query: unknown): Promise<unknown[]> => {
				try {
					return await service.readMany(ids, query);
				} catch (error) {
					if (!isForbidden(error)) throw error;

					return [];
				}
			};
			const base = { fields: ['*', '*.*'] };
			const query = recordQuery(overviewForCollection, collection, base.fields, reads);
			let rows: unknown[];

			try {
				rows = await service.readMany(ids, query);
			} catch (error) {
				if (!isForbidden(error)) throw error;
				// One unknown or hidden deep field refuses the whole query, even one in a branch never
				// taken. Read without the deeper fields; the renderer fails on a marker that needs one.
				rows = await read({ ...base, ...(query.deep && { deep: query.deep }) });
			}

			const byKey = new Map<string, RecordRow>();

			for (const row of rows) {
				const record = row as RecordRow;

				byKey.set(String(record[primary]), record);
			}

			// One entry per id, in selection order, so an unreadable record keeps its place
			// and is reported by id instead of being skipped silently.
			return ids.map((id) => byKey.get(String(id)) ?? null);
		},
	};
}

/**
 * Fit inside the box at print density, never enlarging; the format, and so transparency,
 * is kept. Directus leaves GIF and files without stored dimensions as they are.
 */
function imageTransformation({ width, height }: ImageSize): { transformationParams: Record<string, unknown> } {
	const box = width === null && height === null
		? { width: DEFAULT_IMAGE_PIXELS, height: DEFAULT_IMAGE_PIXELS }
		: {
			...(width !== null && { width: width * IMAGE_DENSITY }),
			...(height !== null && { height: height * IMAGE_DENSITY }),
		};

	return { transformationParams: { ...box, fit: 'inside', withoutEnlargement: true } };
}

function isForbidden(error: unknown): boolean {
	return (error as { code?: unknown } | null)?.code === 'FORBIDDEN';
}

/** How a field leads to another collection, from the schema's relations. */
function relationOf(overview: SchemaOverviewLike, collection: string, field: string): FieldInfo['relation'] {
	const one = overview.relations.find((relation) => relation.collection === collection && relation.field === field);

	if (one) return one.related_collection ? { kind: 'one', collection: one.related_collection } : { kind: 'any', collection: '' };

	const many = overview.relations.find((relation) => relation.related_collection === collection && relation.meta?.one_field === field);

	if (!many) return undefined;

	const junctionField = many.meta?.junction_field ?? undefined;
	const other = junctionField && overview.relations.find((relation) => relation.collection === many.collection && relation.field === junctionField);

	return {
		kind: other && !other.related_collection ? 'any' : 'many',
		collection: many.collection,
		parentField: many.field,
		...(junctionField && { junctionField }),
	};
}

type Deep = { [field: string]: Deep | number };

/** The relations a path follows, and the non-relation field it ends on, if any. */
function followRelations(overview: SchemaOverviewLike, collection: string, path: string[]) {
	const fields: string[] = [];
	let current = collection;
	let toMany = false;
	let related = true;

	// A number is a list position, not a field.
	for (const segment of path.filter((part) => !/^\d+$/.test(part))) {
		const one = overview.relations.find((relation) => relation.collection === current && relation.field === segment);
		const many = overview.relations.find(
			(relation) => relation.related_collection === current && relation.meta?.one_field === segment,
		);
		const next = one?.related_collection ?? many?.collection;

		if (next === undefined) {
			// A plain field (JSON, a scalar, a many-to-any item) ends the query; anything
			// else, like `length`, is left to the renderer.
			if (one || Object.hasOwn(overview.collections[current]?.fields ?? {}, segment)) fields.push(segment);
			related = false;
			break;
		}

		fields.push(segment);
		current = next;
		toMany = !one?.related_collection;
	}

	return { fields, toManyRelation: related && toMany, collection: current };
}

/**
 * The translations fields that a path reads a member of, each once, with whether a path
 * reads through its language. A position or `length` is the list's own, not a member.
 */
function translationUses(overview: SchemaOverviewLike, collection: string, paths: readonly (readonly string[])[]) {
	const uses = new Map<string, { translation: TranslationField; through: boolean }>();

	for (const path of paths.filter((each) => each.length > 1)) {
		const names: string[] = [];
		let current = collection;

		for (const [index, segment] of path.entries()) {
			if (/^\d+$/.test(segment)) continue;

			const one = overview.relations.find((relation) => relation.collection === current && relation.field === segment);
			const many = overview.relations.find(
				(relation) => relation.related_collection === current && relation.meta?.one_field === segment,
			);
			const next = one?.related_collection ?? many?.collection;

			if (next === undefined || next === null) break;

			names.push(segment);

			const field = many?.meta?.junction_field;
			const member = path[index + 1];

			if (
				field && member !== undefined && member !== 'length' && !/^\d+$/.test(member) &&
				overview.collections[current]?.fields?.[segment]?.special?.includes('translations')
			) {
				const language = overview.relations.find((relation) => relation.collection === next && relation.field === field);
				const target = language?.related_collection;

				if (target) {
					const name = names.join('.');
					const use = uses.get(name) ?? {
						translation: { path: [...names], field, collection: target, key: overview.collections[target]?.primary ?? 'id' },
						through: false,
					};

					use.through ||= member === field && path.length > index + 2;
					uses.set(name, use);
				}
			}

			current = next;
		}
	}

	return [...uses.values()];
}

/** The schema field a path ends on, through its relations, or `null` when it names none. */
function fieldAt(overview: SchemaOverviewLike, collection: string, path: readonly string[]) {
	const names = path.filter((part) => !/^\d+$/.test(part));
	const { fields, collection: owner } = followRelations(overview, collection, names);
	const field = names[names.length - 1];

	// The walk stops early inside a JSON field or at an unknown name.
	if (field === undefined || fields.length !== names.length) return null;

	return Object.hasOwn(overview.collections[owner]?.fields ?? {}, field) ? { collection: owner, field } : null;
}

/**
 * The choices of a field's `meta`: the interface's, and the `labels` display's, whose
 * colors win when it has a background. `select-multiple-checkbox-tree` nests them.
 */
function choicesOf(field: unknown): Map<string, Choice> {
	type Meta = { options?: { choices?: unknown } | null; display?: unknown; display_options?: { choices?: unknown } | null };
	const meta = (field as { meta?: Meta | null } | null)?.meta;
	const choices = new Map<string, Choice>();
	const each = (list: unknown, visit: (value: string, entry: Record<string, unknown>) => void): void => {
		if (!Array.isArray(list)) return;

		for (const entry of list as (Record<string, unknown> | null)[]) {
			if (entry === null || typeof entry !== 'object') continue;
			if (entry.value !== null && entry.value !== undefined) visit(String(entry.value), entry);

			each(entry.children, visit);
		}
	};

	each(meta?.options?.choices, (value, entry) => {
		choices.set(value, { text: text(entry.text), background: text(entry.color), foreground: null });
	});

	if (meta?.display !== 'labels') return choices;

	each(meta.display_options?.choices, (value, entry) => {
		const choice = choices.get(value) ?? { text: null, background: null, foreground: null };
		const background = text(entry.background);

		choices.set(value, {
			text: choice.text ?? text(entry.text),
			background: background || choice.background,
			foreground: background ? text(entry.foreground) : null,
		});
	});

	return choices;
}

/**
 * `*.*` covers one relation hop, so only longer relation paths are named. The host cuts
 * every related list at its default row limit without saying so, so the lists a template
 * loops over are read whole.
 */
function recordQuery(
	overview: SchemaOverviewLike,
	collection: string,
	base: string[],
	reads: TemplateReads | undefined,
): { fields: string[]; deep?: Deep } {
	const deeper = (reads?.paths ?? [])
		.filter((path) => path.length > 2)
		.map((path) => followRelations(overview, collection, path).fields)
		.filter((fields) => fields.length > 2)
		.map((fields) => fields.join('.'));
	const deep: Deep = {};
	const translations = translationUses(overview, collection, reads?.paths ?? []);

	// A translated field is picked from whole rows that still name their language.
	for (const { translation, through } of translations) {
		const name = translation.path.join('.');

		if (translation.path.length > 1) deeper.push(`${name}.*`);
		if (through) deeper.push(`${name}.${translation.field}.${translation.key}`);
	}

	for (const list of [...(reads?.lists ?? []), ...translations.map(({ translation }) => translation.path)]) {
		const { fields, toManyRelation } = followRelations(overview, collection, list);

		// In `deep` a key starting with `_` is a query option, so such a list keeps the host limit.
		if (!toManyRelation || fields.some((field) => field.startsWith('_'))) continue;

		let node = deep;

		for (const field of fields) node = (node[field] ??= {}) as Deep;

		node._limit = -1;
	}

	return { fields: [...new Set([...base, ...deeper])], ...(Object.keys(deep).length > 0 && { deep }) };
}

function toTemplate(row: unknown): TemplateRow | null {
	if (row === null || row === undefined) return null;

	const record = row as Record<string, unknown>;

	return {
		id: (record.id as string | number) ?? '',
		html: text(record.html),
		header_html: text(record.header_html),
		footer_html: text(record.footer_html),
		css: text(record.css),
		theme: (record.theme as string | number | null) ?? null,
		logo: optionalId(record.logo),
		pdf_tagged: record.pdf_tagged === true,
		pdf_bookmarks: record.pdf_bookmarks === true,
		pdf_language: text(record.pdf_language),
		pdf_timezone: text(record.pdf_timezone),
		pdf_watermark: text(record.pdf_watermark),
		pdf_password_field: text(record.pdf_password_field),
		pdf_password: text(record.pdf_password),
	};
}

function toTheme(row: unknown): ThemeRow | null {
	if (row === null || row === undefined) return null;

	const record = row as Record<string, unknown>;

	return {
		id: (record.id as string | number) ?? '',
		name: text(record.name),
		css: text(record.css),
	};
}

function text(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	if (typeof value === 'string') return value;

	return String(value);
}

function integer(value: unknown): number | null {
	if (value === null || value === undefined || value === '') return null;

	const parsed = Number(value);

	return Number.isFinite(parsed) ? parsed : null;
}

/** A nullable UUID stored as text; blank legacy values mean no logo. */
function optionalId(value: unknown): string | null {
	if (value === null || value === undefined) return null;

	const id = typeof value === 'string' ? value.trim() : String(value).trim();

	return id === '' ? null : id;
}

/** Reads a stream up to `limit` bytes, closing it on every exit (success, overflow, error). */
async function readCapped(stream: ReadableLike, limit: number): Promise<Uint8Array | null> {
	const chunks: Uint8Array[] = [];
	let total = 0;

	try {
		for await (const raw of stream) {
			const chunk = toBytes(raw);

			total += chunk.byteLength;

			if (total > limit) return null;

			chunks.push(chunk);
		}

		const bytes = new Uint8Array(total);
		let offset = 0;

		for (const chunk of chunks) {
			bytes.set(chunk, offset);
			offset += chunk.byteLength;
		}

		return bytes;
	} finally {
		try {
			stream.destroy?.();
		} catch {
			// Closing the stream is best effort; the read result is what decides the request.
		}
	}
}

function toBytes(value: unknown): Uint8Array {
	if (typeof value === 'string') return new TextEncoder().encode(value);
	if (value instanceof Uint8Array) return new Uint8Array(value);
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();

	throw new TypeError('unsupported stream chunk');
}

function booleanOrNull(value: unknown): boolean | null {
	return typeof value === 'boolean' ? value : null;
}
