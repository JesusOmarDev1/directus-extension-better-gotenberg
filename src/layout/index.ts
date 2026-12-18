import { defineLayout } from '@directus/extensions-sdk';
import '../styles/globals.css';
import PdfSidebar from './pdf-sidebar.vue';

/**
 * Adds the PDF section to the native tabular collection sidebar.
 *
 * Directus 12 exposes the right sidebar through a layout's `slots.sidebar`. Registering
 * the same layout id with undefined main/options/actions keeps the native tabular
 * layout components untouched (Vue treats a missing component argument as a getter)
 * while replacing only its empty sidebar slot.
 */
export default defineLayout({
	id: 'tabular',
	name: '$t:layouts.tabular.tabular',
	icon: 'table_rows',
	component: undefined as never,
	slots: {
		options: undefined as never,
		sidebar: PdfSidebar,
		actions: undefined as never,
	},
	setup: () => ({}),
});
