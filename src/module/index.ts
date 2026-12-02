import { defineModule } from '@directus/extensions-sdk';
import ModuleComponent from './module.vue';

export default defineModule({
	id: 'pdf-generator',
	name: 'Generador de PDFs',
	icon: 'picture_as_pdf',
	routes: [
		{
			path: '',
			component: ModuleComponent,
		},
	],
});
