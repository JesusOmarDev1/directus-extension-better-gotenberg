import { requestInvalid } from '../../diagnostics.ts';
import { runLanguage } from '../../../generate/translations.ts';
import { textAnswer } from './types.ts';
import type { McpTool } from './types.ts';
import type { DataPort, FieldInfo } from '../../../generate/types.ts';
import type { FieldChoices } from '../../../render/index.ts';

/** Bounds of one answer: it goes into a model's context. */
const MAX_FIELDS = 80;
const MAX_CHOICES = 20;
const MAX_CHARS = 12_000;

const MONEY = /price|total|amount|cost|balance|tax|fee|salary|discount/i;
/** A rate or a percentage is not an amount of money, whatever else its name says. */
const RATE = /rate|percent|pct/i;
const DECIMALS = ['decimal', 'float'];

/** A field that obviously holds a record's currency code. */
const CURRENCY = /^currency(_code)?$/i;

/** One block of the answer: the fields of one collection behind one path. */
type Section = {
	title: string;
	open?: string;
	close?: string;
	/** Marker prefix: `$`, `$customer.` or `@item.`. */
	prefix: string;
	/** Path from the record, for the choices. */
	path: string[];
	fields: FieldInfo[];
};

export const describeCollection: McpTool = {
	name: 'describe_collection',
	title: 'Describe the fields of a collection',
	description:
		'The fields of a collection that a PDF template can use and you can read, as ready-to-copy markers: ' +
		'format helpers by type, choice values, relations (one hop deep) and translations.',
	input: {
		collection: { type: 'string', minLength: 1, maxLength: 128, description: 'Collection name, such as "orders".' },
		language: { type: 'string', maxLength: 35, description: 'Language code for the choice texts, such as "es-MX". Default en-US.' },
	},
	required: ['collection'],
	async run(args, { data }) {
		const collection = String(args.collection);
		const fields = await data.describeFields(collection);

		if (fields === null) throw requestInvalid('request.invalid.mcp_collection');

		return textAnswer(await describe(data, collection, fields, args.language as string | undefined));
	},
};

async function describe(data: DataPort, collection: string, fields: FieldInfo[], language: string | undefined): Promise<string> {
	const sections: Section[] = [{ title: 'Own fields', prefix: '$', path: [], fields }];
	const notes: string[] = [];
	// Each description costs one permission check per field, and relations repeat collections.
	const described = new Map<string, Promise<FieldInfo[] | null>>();
	const describeFields = (name: string) => {
		if (!described.has(name)) described.set(name, data.describeFields(name));

		return described.get(name)!;
	};

	for (const field of fields) {
		const { name, relation } = field;

		if (!relation || relation.kind === 'any' || relation.collection.startsWith('directus_')) continue;

		const related = await describeFields(relation.collection);

		if (related === null) {
			notes.push(`${name}: related fields are not readable by you.`);
			continue;
		}

		const visible = related.filter((each) => each.name !== relation.parentField);

		if (relation.kind === 'one') {
			sections.push({ title: `${name} → ${relation.collection} (to one)`, open: `{{#if $${name}}}`, close: '{{/if}}', prefix: `$${name}.`, path: [name], fields: visible });
			continue;
		}

		if (field.special.includes('translations')) {
			await translations(data, collection, field, visible, sections, notes);
			continue;
		}

		const junction = visible.find((each) => each.name === relation.junctionField);
		let rows = visible;

		// Many-to-many: the fields of the other side are read through the junction.
		if (junction?.relation?.kind === 'one' && junction.relation.collection !== 'directus_files') {
			const other = junction.relation.collection;
			const theirs = other.startsWith('directus_') ? null : await describeFields(other);

			if (theirs !== null) {
				rows = [
					...visible.filter((each) => each !== junction),
					...theirs.filter((each) => !each.relation).map((each) => ({ ...each, name: `${junction.name}.${each.name}` })),
				];
			}
		}

		sections.push({ title: `${name} → ${relation.collection} (to many)`, open: `{{#each $${name}}}`, close: '{{/each}}', prefix: '@item.', path: [name], fields: rows });
	}

	const paths = sections.flatMap(({ path, fields: list }) => list.filter((field) => field.choices).map((field) => [...path, ...field.name.split('.')]));
	const choices = paths.length === 0 ? new Map<string, FieldChoices>() : await data.readChoices(collection, paths, runLanguage(language, null).labels);
	// The name of a collection you cannot read is not answered either.
	const readable = new Set<string>();

	for (const { relation } of sections.slice(1).flatMap((section) => section.fields)) {
		if (relation && relation.kind !== 'any' && (await describeFields(relation.collection)) !== null) readable.add(relation.collection);
	}

	const blocks = sections.map((section, index) => {
		// A relation inside a relation is not expanded.
		const cut = index === 0 ? [] : section.fields.filter(({ relation }) => relation && relation.collection !== 'directus_files');
		const shown = section.fields.filter((field) => !cut.includes(field));
		// The currency of the row, else of the record.
		const own = currencyOf(section.fields, section.prefix);
		const currency = own ?? currencyOf(fields, '$');
		const lines = shown
			.slice(0, MAX_FIELDS)
			.flatMap((field) => markers(field, section.prefix, choices.get([...section.path, ...field.name.split('.')].join('.')), index === 0, currency));

		if (shown.length > MAX_FIELDS) lines.push(`(cut: ${shown.length - MAX_FIELDS} more fields)`);

		for (const { name, relation } of cut) {
			const path = `${section.prefix}${name}`;

			if (!readable.has(relation!.collection)) {
				lines.push(`${path}: related fields are not readable by you.`);
				continue;
			}

			lines.push(relation!.kind === 'one'
				? `cut: ${path} — call describe_collection("${relation!.collection}") and prefix its markers with ${path}.`
				: `cut: ${path} is a list (loops nest one level): {{#each ${path}}}…{{/each}}; call describe_collection("${relation!.collection}") for its fields.`);
		}

		const body = section.open ? [section.open, ...lines.map((line) => `  ${line}`), section.close!] : lines;

		return [`## ${section.title}`, ...body].join('\n');
	});
	let answer = `Fields of ${collection} that you can read. Inside {{#each}} use @item; loops nest one level. ` +
		'Guard a to-one relation with {{#if}} as shown. Money is shown with its currency field when there is one, ' +
		'else with number: use {{money field "CODE"}} only when you know the currency is always that code.';

	const cutSections: string[] = [];

	// The notes are short and always kept; a section that does not fit is named instead.
	answer += [blocks[0]!, ...notes].map((block) => `\n\n${block}`).join('');

	for (const [index, block] of blocks.entries()) {
		if (index === 0) continue;
		if (answer.length + block.length > MAX_CHARS) cutSections.push(sections[index]!.title);
		else answer += `\n\n${block}`;
	}

	if (cutSections.length > 0) answer += `\n\n(cut: ${cutSections.join('; ')}. Call describe_collection on each related collection.)`;

	return answer;
}

async function translations(data: DataPort, collection: string, field: FieldInfo, fields: FieldInfo[], sections: Section[], notes: string[]): Promise<void> {
	const { junctionField } = field.relation!;
	const texts = fields.filter((each) => each.name !== junctionField && !each.primary && !each.relation);

	if (texts.length === 0 || junctionField === undefined) return;

	sections.push({
		title: `${field.name} (translations; prints the active language)`,
		prefix: `$${field.name}.`,
		path: [field.name],
		fields: texts,
	});
	notes.push(`All languages: {{#each $${field.name}}}{{ @item.${junctionField} }}: {{ @item.${texts[0]!.name} }}{{/each}}`);

	for (const { collection: languagesOf, key } of await data.readTranslations(collection, [[field.name, texts[0]!.name]])) {
		const codes = (await data.readLanguages(languagesOf, key)).slice(0, MAX_CHOICES).map(({ code }) => code);

		if (codes.length > 0) notes.push(`Language codes: ${codes.join(', ')}`);
	}
}

function currencyOf(fields: FieldInfo[], prefix: string): string | undefined {
	const field = fields.find((each) => CURRENCY.test(each.name) && each.type === 'string');

	return field && `${prefix}${field.name}`;
}

function markers(field: FieldInfo, prefix: string, choices: FieldChoices | undefined, root: boolean, currency: string | undefined): string[] {
	const { name, type, relation, special } = field;
	const path = `${prefix}${name}`;

	if (special.includes('conceal') || special.includes('hash')) return [];

	if (relation) {
		if (relation.kind === 'any') return [`${name}: many-to-any, not supported in templates`];
		if (relation.collection === 'directus_files') return [`{{image ${path} width=200}}`];
		if (special.includes('files')) return [`{{#each ${path}}}{{image @item.${relation.junctionField} width=200}}{{/each}}`];
		// The other relations have a section of their own.
		if (relation.collection.startsWith('directus_')) return [`${path}: related ${relation.collection}; see describe_collection("${relation.collection}")`];

		return root ? [] : [`{{ ${path} }}`];
	}

	if (type === 'alias') return [];

	if (choices && choices.size > 0) {
		const listed = [...choices].slice(0, MAX_CHOICES).map(([value, { text, background }]) =>
			`${value}=${text ?? value}${background ? ` (${background})` : ''}`);

		return [`{{label ${path}}} or {{badge ${path}}} — values: ${listed.join(', ')}${choices.size > MAX_CHOICES ? ', …' : ''}`];
	}

	if (type === 'date') return [`{{date ${path}}}`];
	if (type === 'dateTime' || type === 'timestamp') return [`{{datetime ${path}}}`];
	if (type === 'boolean') return [`{{#if ${path}}}…{{else}}…{{/if}} (boolean)`];

	const decimal = DECIMALS.includes(type);

	if (!field.primary && !/_id$/.test(name) && (decimal || type === 'integer' || type === 'bigInteger')) {
		const number = `{{number ${path} ${decimal ? Math.min(field.scale ?? 2, 20) : 0}}}`;
		const money = decimal && MONEY.test(name) && !RATE.test(name);

		return [money && currency ? `{{money ${path} ${currency}}}` : number];
	}

	if (type === 'json' || type === 'csv') return [`{{ ${path}.property }} (${type}; or {{#each ${path}}} when it is a list)`];

	return [`{{ ${path} }}`];
}
