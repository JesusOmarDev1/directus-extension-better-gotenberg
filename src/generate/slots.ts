import { engineBusy } from './diagnostics.ts';

/**
 * A process-wide limit on engine work (S17, S21).
 *
 * At most `maxActive` runs hold a slot; up to `maxQueued` more wait, and the next one is
 * refused as busy. An aborted waiter leaves the queue at once, so it holds no place.
 */
export function createSlots(maxActive: number, maxQueued: number, cause: string) {
	let active = 0;
	const waiting: (() => void)[] = [];

	return async function withSlot<T>(locale: string | null | undefined, signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
		if (signal?.aborted) throw abortError();

		if (active >= maxActive) {
			if (waiting.length >= maxQueued) throw engineBusy(cause, locale);

			// The finishing run hands its slot over, so `active` does not change.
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
			const next = waiting.shift();

			if (next) next();
			else active -= 1;
		}
	};
}

export function abortError(): Error {
	return Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
}
