import { Readable } from 'node:stream';

/**
 * Delivery to Directus Files (S5).
 *
 * One folder owned by the bundle, one folder per run, one file per run. Nothing here
 * deletes: there is no retention sweep and no cleanup path, because the operator owns
 * cleanup and the folder is expected to accumulate (L3).
 *
 * The folder name carries no record data and the run folder is created only after
 * generation succeeded, so a failed run leaves nothing behind.
 */

export type FilesPort = {
	/** Opens the folder for this run under the bundle's own folder and returns its id. */
	openRunFolder(name: string): Promise<string>;
	/** Stores one generated file inside that folder and returns the Directus file id. */
	upload(input: { filename: string; bytes: Uint8Array; contentType: string; folder: string }): Promise<string>;
};

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema?: unknown };

type FilesApi = {
	uploadOne(stream: unknown, payload: unknown): Promise<{ id?: unknown } | null | undefined>;
};

type FoldersApi = {
	readByQuery(query: unknown): Promise<unknown[]>;
	createOne(payload: unknown): Promise<{ id?: unknown }>;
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

			if (created?.id === undefined || created?.id === null) {
				throw new Error('Directus Folders did not return the created folder id.');
			}

			return String(created.id);
		},

		async upload(input): Promise<string> {
			const files = new services.FilesService(await options());
			const created = await files.uploadOne(Readable.from([Buffer.from(input.bytes)]), {
				title: input.filename,
				filename_download: input.filename,
				type: input.contentType,
				folder: input.folder,
			});

			if (created?.id === undefined || created?.id === null) {
				throw new Error('Directus Files did not return the created file id.');
			}

			return String(created.id);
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

	if (created?.id === undefined || created?.id === null) {
		throw new Error('Directus Folders did not return the bundle folder id.');
	}

	return String(created.id);
}
