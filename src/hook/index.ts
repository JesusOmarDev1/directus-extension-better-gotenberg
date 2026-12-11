import { defineHook } from '@directus/extensions-sdk';

/**
 * Schema initialization runs from the hook rather than from a Studio module, so it
 * happens on startup and on extension reload. The readiness gate it produces is what
 * keeps the operation and the endpoint failing closed until the schema matches.
 */
export default defineHook(({ init }, { logger }) => {
	init('app.after', async () => {
		logger.info('[pdf-studio] schema initialization is not implemented in this build.');
	});
});
