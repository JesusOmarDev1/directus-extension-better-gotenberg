/** How long one render may hold the queue before the next one starts anyway (S23). */
const STUCK_RENDER_MS = 10_000;

/**
 * Pages paint one after another so a long document does not paint all at once. A render
 * that never settles stops holding the queue after `stallMs`; it is left running, so a
 * merely slow page still finishes.
 */
export function createRenderQueue(stallMs = STUCK_RENDER_MS) {
	let tail: Promise<void> = Promise.resolve();
	const unsettled = new Set<Promise<void>>();

	return {
		add(work: () => Promise<void>): Promise<void> {
			const previous = tail;
			const run = previous.then(work);
			const settled = (): void => { unsettled.delete(run); };

			unsettled.add(run);
			run.then(settled, settled);

			tail = previous.then(() => new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, stallMs);
				const done = (): void => {
					clearTimeout(timer);
					resolve();
				};

				run.then(done, done);
			}));

			return run;
		},
		/** Resolves once every added render settled, including one the queue stopped waiting for. */
		idle: async (): Promise<void> => { await Promise.allSettled([...unsettled]); },
	};
}
