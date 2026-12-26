import { requestInvalid } from '../../diagnostics.ts';
import { textAnswer } from './types.ts';
import type { McpTool } from './types.ts';

export const templateGuide: McpTool = {
	name: 'template_guide',
	title: 'Template authoring guide',
	description:
		'The guide to writing PDF Studio templates: syntax, print CSS, error codes and a complete example. ' +
		'Read it before writing a template. Call it without a topic to list the topics.',
	input: { topic: { type: 'string', maxLength: 64, description: 'A topic from the list, such as "syntax". Omit to list the topics.' } },
	async run({ topic }) {
		// Loaded on first use: the text is a chunk of its own in the build.
		const { SKILL } = await import('../skill.ts');

		if (topic === undefined) {
			const list = Object.entries(SKILL).map(([name, { file, text }]) =>
				`- ${name} (${file}): ${/^# (.+)$/m.exec(text)?.[1] ?? 'how to work, rules and checklist'}`);

			return textAnswer(`Topics. Read "overview" first; a link in a text names one of these files, read it by its topic.\n${list.join('\n')}`);
		}

		if (!Object.hasOwn(SKILL, String(topic))) throw requestInvalid('request.invalid.mcp_topic');

		return textAnswer(SKILL[String(topic)]!.text);
	},
};
