import { textAnswer } from './types.ts';
import type { McpTool } from './types.ts';

export const listTemplates: McpTool = {
	name: 'list_templates',
	title: 'List PDF templates',
	description:
		'Lists the PDF Studio templates and themes you can read: id, name, language and theme of each template, ' +
		'and the collections it is assigned to when you can read collection configuration.',
	input: {},
	run: async (_args, { data }) => textAnswer(JSON.stringify(await data.listTemplates())),
};
