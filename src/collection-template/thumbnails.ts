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
	const queue: number[] = [];
	let running = 0;
	let drained: (() => void)[] = [];
	const kept = new Map<number, string>();
	/** Aborted by `release`, so the request stops and a late answer is dropped. */
	const inFlight = new Map<number, AbortController>();

	const set = (id: number, state: ThumbnailState): void => {
		states.set(id, state.status);
		onState(id, state);
	};

	async function fetchOne(id: number): Promise<void> {
		const controller = new AbortController();

		inFlight.set(id, controller);

		try {
			const response = await api.get(`/pdf-studio/thumbnail/${id}`, { responseType: 'blob', signal: controller.signal });

			if (controller.signal.aborted) return;

			const url = urls.createObjectURL(response.data as Blob);

			kept.set(id, url);
			set(id, { status: 'ready', url });
		} catch (error) {
			if (controller.signal.aborted) return;

			const status = (error as { response?: { status?: number } } | null)?.response?.status;

			set(id, { status: status === undefined || DOWN_STATUSES.has(status) ? 'down' : 'failed' });
		} finally {
			// A released id may already be tracking a newer request.
			if (inFlight.get(id) === controller) inFlight.delete(id);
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
			const failed = ids.filter((id) => states.get(id) === 'down' || states.get(id) === 'failed');

			for (const id of failed) states.delete(id);

			return load(failed);
		},
		/** Forgets every picture except the ready ones named in `keep`; answers the forgotten ids. */
		release(keep: readonly number[] = []): number[] {
			const dropped = [...states.keys()].filter((id) => !(keep.includes(id) && states.get(id) === 'ready'));

			queue.length = 0;

			for (const id of dropped) {
				inFlight.get(id)?.abort();
				inFlight.delete(id);
				states.delete(id);

				const url = kept.get(id);

				if (url !== undefined) urls.revokeObjectURL(url);
				kept.delete(id);
			}

			return dropped;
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
