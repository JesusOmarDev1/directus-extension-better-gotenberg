import { defineEndpoint } from '@directus/extensions-sdk';
import { PdfStudioError } from '../shared/errors';

/**
 * Mounted at `/pdf-studio`.
 *
 * `GET /pdf-studio/preview/:collection/:id` renders the HTML without calling Gotenberg.
 * `GET /pdf-studio/download/:collection/:id` streams one PDF without persisting it.
 */
export default defineEndpoint({
	id: 'pdf-studio',
	handler: (router) => {
		router.get('/preview/:collection/:id', () => {
			throw new PdfStudioError('PDF_STUDIO_NOT_IMPLEMENTED', 'Preview is not implemented in this build.');
		});
	},
});
