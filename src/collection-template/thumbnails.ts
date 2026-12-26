/**
 * The thumbnails of the template picker (S31): fetched with the signed-in client, two at
 * a time, held as object URLs and revoked on `release`. A failure only changes the
 * picture, never the list or the selection.
 */

export type ThumbnailState =
	| { status: 'loading' }
	| { status: 'ready'; url: string }
	/** `down`: the generator did not answer; `failed`: this template could not be drawn. */
	| { status: 'down' | 'failed' };

export type ThumbnailClient = {
	get(url: string, config?: Record<string, unknown>): Promise<{ data: unknown }>;
};

export type ObjectUrls = {
	createObjectURL(blob: Blob): string;
	revokeObjectURL(url: string): void;
};

const PARALLEL = 2;
const DOWN_STATUSES = new Set([502, 503, 504]);

export function createThumbnailStore(
	api: ThumbnailClient,
	urls: ObjectUrls,
	onState: (id: number, state: ThumbnailState) => void,
) {
	const states = new Map<number, ThumbnailState['status']>();
	const created: string[] = [];
	const queue: number[] = [];
	let running = 0;
	let drained: (() => void)[] = [];
	/** Bumped by `release`, so an answer that arrives afterwards is dropped. */
	let generation = 0;

	const set = (id: number, state: ThumbnailState): void => {
		states.set(id, state.status);
		onState(id, state);
	};

	async function fetchOne(id: number): Promise<void> {
		const started = generation;

		try {
			const response = await api.get(`/pdf-studio/thumbnail/${id}`, { responseType: 'blob' });

			if (started !== generation) return;

			const url = urls.createObjectURL(response.data as Blob);

			created.push(url);
			set(id, { status: 'ready', url });
		} catch (error) {
			if (started !== generation) return;

			const status = (error as { response?: { status?: number } } | null)?.response?.status;

			set(id, { status: status === undefined || DOWN_STATUSES.has(status) ? 'down' : 'failed' });
		}
	}

	function pump(): void {
		while (running < PARALLEL && queue.length > 0) {
			running += 1;
			void fetchOne(queue.shift() as number).finally(() => {
				running -= 1;
				pump();
			});
		}

		if (running === 0 && queue.length === 0) {
			for (const resolve of drained.splice(0)) resolve();
		}
	}

	/** Asks for every template not asked for yet; resolves when the queue is empty. */
	function load(ids: readonly number[]): Promise<void> {
		for (const id of ids) {
			if (states.has(id)) continue;

			set(id, { status: 'loading' });
			queue.push(id);
		}

		return new Promise((resolve) => {
			drained.push(resolve);
			pump();
		});
	}

	return {
		load,
		retry(ids: readonly number[]): Promise<void> {
			for (const id of ids) {
				const status = states.get(id);

				if (status === 'down' || status === 'failed') states.delete(id);
			}

			return load(ids);
		},
		release(): void {
			generation += 1;
			queue.length = 0;
			states.clear();

			for (const url of created.splice(0)) urls.revokeObjectURL(url);
		},
	};
}

const MAX_ZOOM = 2.5;

/**
 * How far a page picture can be enlarged from its top-left corner while keeping all its
 * ink (S33): a few words are unreadable at card size, a full page is left as it is.
 * `data` is RGBA; anything visibly darker than paper counts as ink.
 */
export function pageZoom(data: Uint8ClampedArray, width: number, height: number): number {
	let right = 0;
	let bottom = 0;

	for (let at = 0; at < data.length; at += 4) {
		if (Math.min(data[at] as number, data[at + 1] as number, data[at + 2] as number) >= 240) continue;

		right = Math.max(right, ((at / 4) % width) + 1);
		bottom = Math.floor(at / 4 / width) + 1;
	}

	if (right === 0) return 1;

	// The same blank strip after the ink, on both axes, so it does not touch the edge.
	const pad = width * 0.05;

	return Math.max(1, Math.min(MAX_ZOOM, width / (right + pad), height / (bottom + pad)));
}
