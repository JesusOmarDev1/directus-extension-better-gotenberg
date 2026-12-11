import { defineOperationApp } from '@directus/extensions-sdk';

/**
 * Options shown when the operation is placed inside a Flow.
 *
 * They are static on purpose: an operation cannot query `pdf_templates` while the
 * flow is being edited. The template is normally resolved from the record's
 * collection, so the operator only overrides it for the rare exception.
 *
 * `collection` and `ids` are the run-time values the flow supplies, so both accept a
 * Flow token such as `{{ $trigger }}`; the trigger payload may be a plain id array or
 * an object carrying `{ collection, ids }`. The suffix override only replaces the
 * readable part of the filename, never the configured prefix.
 */
export default defineOperationApp({
	id: 'pdf-studio-generate',
	name: 'PDF Studio: generate',
	icon: 'picture_as_pdf',
	description: 'Renders records with a PDF Studio template and converts them with Gotenberg.',
	overview: ({ collection, template, output, filename_suffix }) => [
		{ label: 'Collection', text: collection || 'From the trigger payload' },
		{ label: 'Template', text: template || 'From the record collection' },
		{ label: 'Batch output', text: output === 'merged' ? 'One merged PDF' : 'Separate PDFs in a ZIP' },
		{ label: 'Filename suffix', text: filename_suffix || 'From the title, description or record id' },
	],
	options: [
		{
			field: 'collection',
			name: 'Collection',
			type: 'string',
			meta: {
				width: 'full',
				interface: 'input',
				note: 'Collection the selected records belong to, for example {{ $trigger.collection }}. Leave empty to take it from the trigger payload.',
				options: { placeholder: 'invoices' },
			},
		},
		{
			field: 'ids',
			name: 'Record IDs',
			type: 'json',
			meta: {
				width: 'full',
				interface: 'input-code',
				note: 'Selected record ids, or the whole trigger payload: {{ $trigger }}.',
				options: { language: 'json', template: '{{ $trigger }}' },
			},
		},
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
		{
			field: 'filename_suffix',
			name: 'Filename suffix',
			type: 'string',
			meta: {
				width: 'half',
				interface: 'input',
				note: 'Overrides the readable part of the filename. The configured prefix is kept.',
				options: { placeholder: 'Optional, for example contrato' },
			},
		},
	],
});
