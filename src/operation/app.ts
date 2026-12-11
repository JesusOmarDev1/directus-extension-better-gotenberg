import { defineOperationApp } from '@directus/extensions-sdk';

/**
 * Options shown when the operation is placed inside a Flow.
 *
 * They are static on purpose: an operation cannot query `pdf_templates` while the
 * flow is being edited. The template is normally resolved from the record's
 * collection, so the operator only overrides it for the rare exception.
 */
export default defineOperationApp({
	id: 'pdf-studio-generate',
	name: 'PDF Studio: generate',
	icon: 'picture_as_pdf',
	description: 'Renders records with a PDF Studio template and converts them with Gotenberg.',
	overview: ({ template, output }) => [
		{ label: 'Template', text: template || 'From the record collection' },
		{ label: 'Batch output', text: output === 'merged' ? 'One merged PDF' : 'Separate PDFs in a ZIP' },
	],
	options: [
		{
			field: 'template',
			name: 'Template',
			type: 'string',
			meta: {
				width: 'full',
				interface: 'input',
				note: 'Template ID. Leave empty to resolve it from the record collection.',
				options: { placeholder: 'Optional template ID' },
			},
		},
		{
			field: 'output',
			name: 'Batch output',
			type: 'string',
			meta: {
				width: 'half',
				interface: 'select-dropdown',
				options: {
					choices: [
						{ text: 'Separate PDFs in a ZIP', value: 'zip' },
						{ text: 'One merged PDF', value: 'merged' },
					],
				},
			},
		},
	],
});
