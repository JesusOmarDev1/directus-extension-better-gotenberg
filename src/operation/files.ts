import { Readable } from 'node:stream';

/**
 * Delivery to Directus Files (S5).
 *
 * One folder owned by the bundle, one folder per run, one file per run. Nothing here
 * deletes: there is no retention sweep and no cleanup path, because L3 leaves cleanup
 * to the operator and the bundle folder is expected to accumulate.
 *
 * What a failure leaves behind: generation fails before this module is touched, so a
 * run that cannot render or convert creates no folder. An upload failure happens after
 * the run folder exists, so it can leave that folder (empty) behind, and it can leave a
 * file row if Directus stored the file and failed afterwards. The bundle does not remove
 * either one: deleting would introduce the retention path L3 forbids, and a folder the
 * operator reused must not disappear under a failed run. Cleanup stays manual, on the
 * bundle folder, as the documentation states.
 */

export type FilesPort = {
	/** Opens the folder for this run under the bundle's own folder and returns its id. */
	openRunFolder(name: string): Promise<string>;
	/** Stores one generated file inside that folder and returns the Directus file id. */
	upload(input: { filename: string; bytes: Uint8Array; contentType: string; folder: string }): Promise<string>;
};

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema?: unknown };

type FilesApi = {
	uploadOne(stream: unknown, payload: unknown): Promise<unknown>;
};

type FoldersApi = {
	readByQuery(query: unknown): Promise<unknown[]>;
	createOne(payload: unknown): Promise<unknown>;
};

type ServicesLike = {
	FilesService: new (options: ServiceOptions) => FilesApi;
	FoldersService: new (options: ServiceOptions) => FoldersApi;
};

/** What the Files port needs from the host context. */
export type FilesContext = {
	services: unknown;
	database: unknown;
	accountability: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
};

/** The folder the bundle owns. Created once, then reused. */
export const ROOT_FOLDER_NAME = 'PDF Studio';

export function createFilesPort(context: FilesContext): FilesPort {
	const services = context.services as ServicesLike;
	let schema: unknown = null;

	const options = async (): Promise<ServiceOptions> => {
		schema = schema ?? (await context.getSchema());

		return { knex: context.database, accountability: context.accountability, schema };
	};

	return {
		async openRunFolder(name: string): Promise<string> {
			const folders = new services.FoldersService(await options());
			const root = await ensureRootFolder(folders);
			const created = await folders.createOne({ name, parent: root });

			return createdKey(created, 'Directus Folders did not return the created folder id.');
		},

		async upload(input): Promise<string> {
			const files = new services.FilesService(await options());
			const created = await files.uploadOne(Readable.from([Buffer.from(input.bytes)]), {
				title: input.filename,
				filename_download: input.filename,
				type: input.contentType,
				folder: input.folder,
			});

			return createdKey(created, 'Directus Files did not return the created file id.');
		},
	};
}

async function ensureRootFolder(folders: FoldersApi): Promise<string> {
	const existing = await folders.readByQuery({
		filter: { name: { _eq: ROOT_FOLDER_NAME }, parent: { _null: true } },
		limit: 1,
	});
	const found = existing[0] as { id?: unknown } | undefined;

	if (found?.id !== undefined && found?.id !== null) return String(found.id);

	const created = await folders.createOne({ name: ROOT_FOLDER_NAME, parent: null });

	return createdKey(created, 'Directus Folders did not return the bundle folder id.');
}

/**
 * The key of a row that was just created.
 *
 * Directus 12.2.0 returns the primary key itself, not the row: `ItemsService.createOne`
 * (`api/dist/services/items.js`, `return primaryKey`) — which `FoldersService` uses — and
 * `FilesService.uploadOne` (`api/dist/services/files.js`, `return primaryKey`) both answer
 * with a bare value, a UUID string for these collections. A row object carrying an `id`
 * is still accepted, so a host that returns the full item keeps working. Anything else is
 * a failure: an invented id would send the upload to a folder that does not exist, or
 * report a file id the operator cannot open.
 */
function createdKey(result: unknown, missing: string): string {
	const key = typeof result === 'object' && result !== null ? (result as { id?: unknown }).id : result;

	if (key === null || key === undefined || key === '') throw new Error(missing);

	return String(key);
}
