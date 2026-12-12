import { defineInterface } from '@directus/extensions-sdk';
import InterfaceComponent from './interface.vue';

export default defineInterface({
	id: 'pdf-studio-actions',
	name: 'PDF Studio actions',
	icon: 'picture_as_pdf',
	description: 'Preview, download or regenerate a PDF Studio document for this record.',
	component: InterfaceComponent,
	/**
	 * The two field options this interface reads (S15).
	 *
	 * `linked_file_field` names the record field the Flow links a generated PDF into.
	 * Leaving it blank uses `pdf_file`. `default_template` is the remembered template:
	 * the interface writes it here through the host's own field-options path when an
	 * operator picks a template while editing, and reads it back as the initial
	 * selection while that template is still readable.
	 */
	options: [
		{
			field: 'linked_file_field',
			name: 'Linked file field',
			type: 'string',
			meta: {
				interface: 'input',
				width: 'half',
				options: { placeholder: 'pdf_file' },
				note: 'Record field that holds the PDF linked by the Flow. Leave blank for pdf_file. Nothing is written to it.',
			},
		},
		{
			field: 'default_template',
			name: 'Default template',
			type: 'string',
			meta: {
				interface: 'input',
				width: 'half',
				options: { placeholder: 'Template ID' },
				note: 'Template ID used as the initial selection. Saved here when an operator picks a template while editing.',
			},
		},
	],
	types: ['alias'],
	localTypes: ['presentation'],
	group: 'presentation',
});
