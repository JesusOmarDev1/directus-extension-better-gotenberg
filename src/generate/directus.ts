import type { DataPort, RecordRow, SettingsRow, TemplateRow, ThemeRow } from './types.ts';

/**
 * The only module that turns a host context into a `DataPort`.
 *
 * Every service it builds carries `accountability` from the request, so template,
 * theme, settings, record and related-item reads are all permission checked by
 * Directus itself (S7). It reads nothing at import time and never falls back to a
 * system context.
 */

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema?: unknown };

type ItemsApi = {
	readByQuery(query: unknown): Promise<unknown[]>;
	readOne(key: unknown): Promise<unknown>;
	readMany(keys: readonly unknown[], query?: unknown): Promise<unknown[]>;
};

type ServicesLike = {
	ItemsService: new (collection: string, options: ServiceOptions) => ItemsApi;
};

type SchemaOverviewLike = {
	collections: Record<string, { primary: string } | undefined>;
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
				optimize_passes: optimizePassesOrNull(record.optimize_passes),
			};
		},

		async readTemplateById(id): Promise<TemplateRow | null> {
			try {
				return toTemplate(await (await items(TEMPLATES)).readOne(id));
			} catch {
				return null;
			}
		},

		async readTemplatesForCollection(collection): Promise<TemplateRow[]> {
			const rows = await (await items(TEMPLATES)).readByQuery({
				filter: { collection: { _eq: collection } },
				// Two is enough to tell "one" from "more than one" without reading the collection.
				limit: 2,
			});

			return rows.map((row) => toTemplate(row)).filter((row): row is TemplateRow => row !== null);
		},

		async readThemeById(id): Promise<ThemeRow | null> {
			try {
				const row = await (await items(THEMES)).readOne(id);

				return toTheme(row);
			} catch {
				return null;
			}
		},

		async readRecords(collection, ids): Promise<readonly (RecordRow | null)[]> {
			if (ids.length === 0) return [];

			const overviewForCollection = await schema();
			const primary = overviewForCollection.collections[collection]?.primary ?? 'id';
			const rows = await (await items(collection)).readMany(ids, { fields: ['*', '*.*'] });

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

function toTemplate(row: unknown): TemplateRow | null {
	if (row === null || row === undefined) return null;

	const record = row as Record<string, unknown>;

	return {
		id: (record.id as string | number) ?? '',
		collection: text(record.collection) ?? '',
		html: text(record.html),
		header_html: text(record.header_html),
		footer_html: text(record.footer_html),
		css: text(record.css),
		theme: (record.theme as string | number | null) ?? null,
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

function booleanOrNull(value: unknown): boolean | null {
	return typeof value === 'boolean' ? value : null;
}

/** The five optimizer passes as the row stores them, or null when the value is not an object. */
function optimizePassesOrNull(value: unknown): SettingsRow['optimize_passes'] {
	if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) return null;

	const record = value as Record<string, unknown>;
	const pick = (key: string): boolean | null => (typeof record[key] === 'boolean' ? (record[key] as boolean) : null);

	return {
		object_streams: pick('object_streams'),
		dedup: pick('dedup'),
		recompress_images: pick('recompress_images'),
		compress_streams: pick('compress_streams'),
		subset_fonts: pick('subset_fonts'),
	};
}
