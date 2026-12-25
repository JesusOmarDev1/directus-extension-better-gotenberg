import { MAX_CONCURRENT_MERGES, MAX_PROCESS_CONVERSIONS, MAX_QUEUED_CONVERSIONS, MAX_QUEUED_MERGES } from '../shared/limits.ts';
import { engineBusy } from './diagnostics.ts';

/**
 * A process-wide limit on engine work (S17, S21).
 *
 * At most `max` runs hold a slot. Up to `maxQueued` more wait, and the next one is refused
 * as busy. An aborted waiter leaves the queue at once, so it holds no place.
 */
function createSlots(max: number, maxQueued: number, cause: string) {
	let active = 0;
	const waiting: (() => void)[] = [];

	return async function withSlot<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
		if (signal?.aborted) throw abortError();

		if (active >= max) {
			if (waiting.length >= maxQueued) throw engineBusy(cause);

			// The releasing run counts the slot before it grants it.
			await new Promise<void>((resolve, reject) => {
				const grant = (): void => {
					signal?.removeEventListener('abort', leave);
					resolve();
				};
				const leave = (): void => {
					waiting.splice(waiting.indexOf(grant), 1);
					reject(abortError());
				};

				waiting.push(grant);
				signal?.addEventListener('abort', leave, { once: true });
			});
		} else {
			active += 1;
		}

		try {
			if (signal?.aborted) throw abortError();

			return await run();
		} finally {
			active -= 1;
			const next = waiting.shift();

			if (next !== undefined) {
				active += 1;
				next();
			}
		}
	};
}

export const withConversionSlot = createSlots(MAX_PROCESS_CONVERSIONS, MAX_QUEUED_CONVERSIONS, 'conversion queue full');

/** Merges are not Chromium work, so they have their own limit. */
export const withMergeSlot = createSlots(MAX_CONCURRENT_MERGES, MAX_QUEUED_MERGES, 'merge queue full');

export function abortError(): Error {
	return Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
}
