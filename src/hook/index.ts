import { defineHook } from '@directus/extensions-sdk';
import { installDirectus } from '../schema/install.ts';
import { formatConflict } from '../schema/plan.ts';

/**
 * Startup initialization. This is the only place privileged schema writes run:
 * services are built with `accountability: null` inside the installer. Repeated
 * starts re-plan from the inspected schema, so a second run writes nothing.
 *
 * On any conflict or failure the generator stays unavailable; the operator
 * fixes the named collection/field and restarts Directus. Details go to the
 * server log, never to the API or the Studio module.
 */
export default defineHook(({ init }, context) => {
	init('app.before', async () => {
		try {
			const report = await installDirectus(context);

			for (const conflict of report.conflicts) {
				context.logger.error(`[better-gotenberg] schema conflict: ${formatConflict(conflict)}`);
			}

			if (report.error) {
				context.logger.error(`[better-gotenberg] schema initialization failed: ${report.error}`);
				return;
			}

			if (!report.ready) {
				context.logger.error(
					`[better-gotenberg] schema is not ready; the PDF generator stays unavailable until the conflict is fixed and Directus restarts.`,
				);
				return;
			}

			context.logger.info(
				`[better-gotenberg] schema ready: ${report.created.length} created, ${report.reused.length} reused.`,
			);
		} catch (error) {
			context.logger.error(
				`[better-gotenberg] schema initialization failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	});
});
