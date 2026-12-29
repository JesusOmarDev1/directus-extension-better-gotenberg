import { MAX_CONCURRENT_IMAGE_READS, MAX_DOCUMENT_IMAGE_BYTES, MAX_IMAGE_BYTES, MAX_IMAGE_SIZES, MAX_RUN_IMAGE_BYTES } from '../shared/limits.ts';
import { documentImagesTooLarge, imageRefused, imageSizesExceeded, runImagesTooLarge } from './diagnostics.ts';
import { inspectImage } from './logo.ts';
import { abortError } from './slots.ts';
import type { ImageSource, RecordRenderer } from './record.ts';
import type { DataPort, RecordRow } from './types.ts';

/**
 * The images of a run (S11, S12).
 *
 * Which files a template needs depends on its branches, loops and filters, so every record
 * is first rendered only to collect the markers it evaluates. Each distinct file and box is
 * then read once, under the requester's accountability, and the answer of this function
 * supplies the data URIs to the real render. An image in an untaken branch is never read.
 */

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];

type Wanted = Parameters<ImageSource>;

const keyOf = ([, { id, width, height }]: Wanted): string => `${id}|${width}|${height}`;

export async function loadImages(
	render: RecordRenderer,
	records: readonly { record: RecordRow; id: string }[],
	data: Pick<DataPort, 'readImageById'>,
	signal?: AbortSignal,
): Promise<ImageSource | undefined> {
	if (render.reads.images !== true) return undefined;

	const documents = records.map(({ record, id }) => {
		const wanted: Wanted[] = [];

		render(record, id, (part, request) => {
			wanted.push([part, request]);

			return '';
		});

		return { id, wanted };
	});

	// Distinct files in the order the documents ask for them, with the first marker of each.
	const first = new Map<string, { record: string; wanted: Wanted }>();

	for (const { id, wanted } of documents) {
		for (const one of wanted) if (!first.has(keyOf(one))) first.set(keyOf(one), { record: id, wanted: one });
	}

	const queue = [...first];
	const sizes = new Map<string, number>();

	for (const [, { record, wanted: [part, request] }] of queue) {
		const file = request.id.toLowerCase();
		const count = (sizes.get(file) ?? 0) + 1;

		if (count > MAX_IMAGE_SIZES) throw imageSizesExceeded({ record, part, line: request.line, column: request.column });

		sizes.set(file, count);
	}

	const loaded = new Map<string, ReturnType<typeof inspectImage>>();
	let next = 0;
	let held = 0;
	let failed = false;

	const worker = async (): Promise<void> => {
		while (!failed && next < queue.length) {
			if (signal?.aborted === true) throw abortError();

			const [key, { wanted: [, request] }] = queue[next++] as (typeof queue)[number];
			const image = inspectImage(await data.readImageById(request.id, request), MAX_IMAGE_BYTES, IMAGE_TYPES);

			loaded.set(key, image);

			// Nothing is thrown here: which read finished first must not choose the error.
			if (typeof image === 'string' || (held += image.byteLength) > MAX_RUN_IMAGE_BYTES) failed = true;
		}
	};

	await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_IMAGE_READS, queue.length) }, worker));

	if (signal?.aborted === true) throw abortError();

	// Reads start in order and every started one finishes, so what was read is a prefix of
	// the queue and its first failure in that order is the same on every run.
	let read = 0;

	for (const [key, { record, wanted: [part, request] }] of queue) {
		const image = loaded.get(key);

		if (image === undefined) break;
		if (typeof image === 'string') throw imageRefused(image, { record, part, line: request.line, column: request.column });
		if ((read += image.byteLength) > MAX_RUN_IMAGE_BYTES) throw runImagesTooLarge();
	}

	const embedded = (one: Wanted) => loaded.get(keyOf(one)) as { dataUri: string; byteLength: number };
	let total = 0;

	// Checked before the real render, so an oversized document is never built.
	for (const { id, wanted } of documents) {
		const bytes = wanted.reduce((sum, one) => sum + embedded(one).byteLength, 0);

		if (bytes > MAX_DOCUMENT_IMAGE_BYTES) throw documentImagesTooLarge(id);
		if ((total += bytes) > MAX_RUN_IMAGE_BYTES) throw runImagesTooLarge();
	}

	return (part, request) => embedded([part, request]).dataUri;
}
