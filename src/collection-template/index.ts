import { defineInterface } from '@directus/extensions-sdk';

import InterfaceComponent from './index.vue';
import { INTERFACE_ID } from './selection.ts';

/**
 * The admin selector for the collection-level template assignment (S1).
 *
 * The field is `directus_collections.pdf_studio_template` (see `SYSTEM_SCHEMA`), so Studio
 * shows it inside the collection's settings form and the native Guardar button persists
 * the chosen template with the rest of the collection meta. A role without field
 * permissions keeps the selector read-only, and the server enforces the assignment for
 * every user regardless of who set it.
 */
export default defineInterface({
	id: INTERFACE_ID,
	icon: 'picture_as_pdf',
	component: InterfaceComponent,
	name: 'Collection PDF template',
	description: 'Select the PDF Studio template this collection uses for its documents.',
	types: ['integer'],
	localTypes: ['standard'],
	group: 'selection',
	options: [],
});
