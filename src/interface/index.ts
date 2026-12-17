import { defineInterface } from '@directus/extensions-sdk';
import InterfaceComponent from './interface.vue';

export default defineInterface({
	id: 'pdf-studio-actions',
	name: 'PDF Studio actions',
	icon: 'picture_as_pdf',
	description: 'Preview and download a PDF Studio document for this record.',
	component: InterfaceComponent,
	/**
	 * The field option this interface reads and writes (S15, S21).
	 *
	 * `default_template` is the remembered template: the interface writes it here
	 * through the host's own field-options path when an operator picks a template
	 * while editing, and reads it back as the initial selection while that template
	 * is still readable.
	 */
	options: [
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
