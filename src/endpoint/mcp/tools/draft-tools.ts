import { checkDraft, previewDraft } from '../../../generate/draft.ts';
import { requestInvalid } from '../../diagnostics.ts';
import { textAnswer } from './types.ts';
import type { McpContext, McpTool } from './types.ts';
import type { Draft } from '../../../generate/draft.ts';

/** `validate_template` and `preview_template`: the two tools that take an unsaved draft. */

const MAX_BODY = 200_000;
const MAX_CSS = 100_000;

const id = (description: string) => ({ anyOf: [{ type: 'integer' }, { type: 'string', minLength: 1, maxLength: 64 }], description });

const DRAFT_INPUT = {
	collection: { type: 'string', minLength: 1, maxLength: 128, description: 'Collection whose records the template prints.' },
	body: { type: 'string', minLength: 1, maxLength: MAX_BODY, description: 'Template body markup (pdf_templates.html), without <html>, <head> or <body>.' },
	css: { type: 'string', maxLength: MAX_CSS, description: 'Template stylesheet (pdf_templates.css); @page goes here.' },
	theme: id('Theme id from list_templates. Default: the first theme you can read.'),
	language: { type: 'string', maxLength: 35, pattern: '^[A-Za-z0-9]+([-_][A-Za-z0-9]+)*$', description: 'Language of the document, such as "es-MX". Default en-US.' },
};

/** The draft with its theme, and what the answer says about that choice. */
async function draftOf(args: Record<string, unknown>, { data }: McpContext) {
	let theme = args.theme as string | number | undefined;
	let chosen = `theme ${theme}`;

	if (theme === undefined) {
		const first = (await data.listTemplates()).themes.sort((a, b) => Number(a.id) - Number(b.id))[0];

		theme = first?.id;
		chosen = first ? `theme ${first.id} (${first.name}), the first you can read; a saved template needs a theme` : 'no theme';
	}

	return { draft: { ...args, theme } as unknown as Draft, chosen };
}

/** The most characters of a marker an answer quotes. */
const MAX_QUOTE = 60;

/**
 * The marker at a position of the draft, quoted. The renderer's own messages never repeat
 * template text, because people who only generate PDFs read them; here it is the caller's draft.
 */
function markerAt(body: string, line: number, column: number): string {
	const rest = body.split('\n').slice(line - 1).join('\n').slice(column - 1);
	const end = rest.indexOf('}}');
	const marker = end === -1 ? rest : rest.slice(0, end + 2);
	const quoted = JSON.stringify(marker.length > MAX_QUOTE ? `${marker.slice(0, MAX_QUOTE)}…` : marker);

	return `, at ${quoted}${/^\{\{\s*(?:count|sum|avg|min|max)\b/.test(marker) ? TOTAL_FORMS : ''}`;
}

const TOTAL_FORMS = '. Totals: {{count $list}}, {{count($list where(…))}}, {{sum($list, field)}}; the path cannot go through a second list';

function problemsAnswer(problems: unknown[], context: McpContext, body: string) {
	const lines = problems.map((problem) => {
		const cause = (problem as { cause?: { line?: unknown; column?: unknown } }).cause;
		const at = typeof cause?.line === 'number'
			? ` (body line ${cause.line}, column ${cause.column}${markerAt(body, cause.line, Number(cause.column))})`
			: '';

		return `- ${context.describeError(problem)}${at}`;
	});

	return textAnswer(`${lines.length} problem${lines.length === 1 ? '' : 's'}:\n${lines.join('\n')}`, true);
}

export const validateTemplateTool: McpTool = {
	name: 'validate_template',
	title: 'Check a draft template',
	description:
		'Checks an unsaved template as generation would: syntax, fields reachable and readable, CSS safety, theme ' +
		'and translations. Answers OK, or each problem with its code, message and position. Saves nothing.',
	input: DRAFT_INPUT,
	required: ['collection', 'body'],
	async run(args, context) {
		const { draft, chosen } = await draftOf(args, context);
		const record = await context.data.firstRecordId(draft.collection);
		// Absent and unreadable answer alike; without this, no record would read as merely empty.
		const unknown = (await context.data.describeFields(draft.collection)) === null ? [requestInvalid('request.invalid.mcp_collection')] : [];
		const problems = [...unknown, ...(await checkDraft(draft, record, context))];

		if (problems.length > 0) return problemsAnswer(problems, context, draft.body);

		return textAnswer(record === null
			? `OK for syntax, theme and CSS (${chosen}). Fields were NOT checked: there is no record of that collection you can read.`
			: `OK. Checked against record ${record} (the first you can read), ${chosen}. A branch or loop that record does not run is not checked: preview other records.`);
	},
};

export const previewTemplate: McpTool = {
	name: 'preview_template',
	title: 'Preview a draft template',
	description:
		'Renders an unsaved template with one real record: one page of the real PDF as an image, and its page ' +
		'count. To choose the record, find its id with the Directus MCP server\'s items tool, or use an id the ' +
		'user gives; without id the first record you can read is used. Saves nothing.',
	input: {
		...DRAFT_INPUT,
		id: id('Record id, from the Directus MCP items tool or the user. Default: the first record you can read.'),
		page: { type: 'integer', minimum: 1, maximum: 100, description: 'Which page to show, one image per call. Default 1.' },
	},
	required: ['collection', 'body'],
	async run(args, context) {
		const { id: asked, page = 1, ...rest } = args as { id?: string | number; page?: number } & Record<string, unknown>;
		const { draft, chosen } = await draftOf(rest, context);
		const record = asked === undefined ? await context.data.firstRecordId(draft.collection) : String(asked);

		if (record === null) throw requestInvalid('request.invalid.mcp_no_record');

		let preview;

		try {
			preview = await previewDraft(draft, record, page, context);
		} catch (error) {
			if (context.signal.aborted) throw error;

			const problems = await checkDraft(draft, record, context);

			// The check stops before the engine, so an engine failure is not among them.
			return problemsAnswer(problems.length > 0 ? problems : [error], context, draft.body);
		}

		if (preview.png === null) throw requestInvalid('request.invalid.mcp_page', { pages: preview.pages });

		return {
			content: [
				{ type: 'image', data: preview.png.toString('base64'), mimeType: 'image/png' },
				{
					type: 'text',
					text:
						`Record ${record}${asked === undefined ? ' (the first you can read)' : ''}, ${chosen}. ` +
						`The image is page ${page} of ${preview.pages} of the real PDF: page breaks, repeated table headers and ` +
						'@page margin boxes are as generated. Check every page.',
				},
			],
		};
	},
};
