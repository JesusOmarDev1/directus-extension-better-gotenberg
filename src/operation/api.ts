import { defineOperationApi } from '@directus/extensions-sdk';
import { PdfStudioError } from '../shared/errors';

export type GenerateOptions = {
	/** Template UUID. Empty resolves the template from the record collection. */
	template?: string | null;
	/** Batch output shape for more than one record. */
	output?: 'zip' | 'merged' | null;
};

export default defineOperationApi<GenerateOptions>({
	id: 'pdf-studio-generate',
	handler: async () => {
		throw new PdfStudioError(
			'PDF_STUDIO_NOT_IMPLEMENTED',
			'PDF Studio generation is not implemented in this build.',
		);
	},
});
