import { narrowedPasses } from '../shared/passes.ts';
import { DEFAULT_IMAGE_PIXELS, IMAGE_DENSITY, MAX_IMAGE_BYTES, MAX_LOGO_BYTES } from '../shared/limits.ts';
import { collectionTemplateId } from '../shared/template-assignment.ts';
import type { TemplateReads } from '../render/index.ts';
import type { DataPort, ImageSize, LogoAsset, RecordRow, SettingsRow, TemplateAssignment, TemplateRow, ThemeRow } from './types.ts';

/**
 * The only module that turns a host context into a `DataPort`.
 *
 * Every user data service it builds carries `accountability` from the request, so
 * template, theme, record and related-item reads are all permission checked by
 * Directus itself (S7). It reads nothing at import time and never falls back to a
 * system context.
 *
 * Two reads go through the collection services as system configuration: the
 * template's `pdf_password_field` and `pdf_watermark` (after the requester has read
 * the template itself), so a role's field permissions can never silently drop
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

type ServicesLike = {
	ItemsService: new (collection: string, options: ServiceOptions) => ItemsApi;
	CollectionsService: new (options: ServiceOptions) => CollectionsApi;
	AssetsService?: new (options: ServiceOptions) => AssetsApi;
};

type SchemaOverviewLike = {
	collections: Record<string, { primary: string; fields?: Record<string, unknown> } | undefined>;
	relations: {
		collection: string;
		field: string;
		related_collection: string | null;
		meta?: { one_field?: string | null } | null;
	}[];
};

/** What the pipeline needs from the host context the entry receives. */
export type DataContext = {
	services: unknown;
	database: unknown;
	accountability: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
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

				// System-scoped on purpose: two administrator-owned settings of that template.
				const configuration = await new services.ItemsService(TEMPLATES, {
					knex: context.database,
					accountability: null,
					schema: await schema(),
				}).readOne(id, { fields: ['pdf_password_field', 'pdf_watermark'] });

				return toTemplate({ ...(row as object), ...(configuration as object) });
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

		async readImageById(id, size) {
			try {
				return await readAsset(id, MAX_IMAGE_BYTES, imageTransformation(size));
			} catch (error) {
				// Directus checks access first and answers a missing file the same way; any
				// other failure comes after it, so telling it apart discloses nothing.
				return { state: isForbidden(error) ? 'unreadable' : 'unprocessable' };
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

	return { fields, toManyRelation: related && toMany };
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

	for (const list of reads?.lists ?? []) {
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
