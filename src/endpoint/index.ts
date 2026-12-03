import { defineEndpoint } from '@directus/extensions-sdk';
import { checkReadiness } from '../schema/ready.ts';

/**
 * Availability only. The generator may operate solely when the schema matches
 * the declarative description; conflict details stay in the server log.
 */
export default defineEndpoint((router, context) => {
	router.get('/status', async (_request, response) => {
		const readiness = await checkReadiness(context);
		response.status(readiness.ready ? 200 : 503).json({ ready: readiness.ready });
	});
});
