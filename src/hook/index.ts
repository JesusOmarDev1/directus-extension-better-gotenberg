import { defineHook } from '@directus/extensions-sdk';

import { markFailed } from '../shared/readiness.ts';
import { initializeSchema } from '../shared/schema/index.ts';

/**
 * Schema initialization runs from the hook rather than from a Studio module, so it
 * happens on startup and on extension reload. The readiness gate it produces is what
 * keeps the operation and the endpoint failing closed until the schema matches, and
 * a failure is recorded there instead of interrupting the Directus start.
 */
export default defineHook(({ init }, context) => {
	init('app.after', async () => {
		try {
			await initializeSchema(context);
		} catch (error) {
			// `initializeSchema` records its own failures; this guard only covers a
			// defect in the bundle itself, which must not take the process down either.
			const detail = error instanceof Error ? error.message : String(error);

			markFailed(detail);
			context.logger.error(`[pdf-studio] schema initialization failed unexpectedly: ${detail}`);
		}
	});
});
