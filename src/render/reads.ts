import { conditionExpressions } from './conditions.ts';
import type { Condition } from './conditions.ts';
import type { Expression } from './expression.ts';
import type { TemplateNode, ValuePath } from './syntax.ts';

/** What compiled templates read from a record, as path segments from its root. */
export type TemplateReads = {
	/** Every path a marker reads, `@item` paths resolved against their loop. */
	paths: string[][];
	/** The paths a loop repeats over. */
	lists: string[][];
	/** Present when an `{{image}}` marker may ask for a file. */
	images?: true;
	/** The fields of `{{label}}` and `{{badge}}` markers, when there are any. */
	labels?: string[][];
	/** Present when a `{{badge}}` marker needs its style. */
	badges?: true;
};

/** `onRead` also gets how many leading segments of a path are the row of its loop, total or `where`. */
export function templateReads(
	templates: readonly (readonly TemplateNode[])[],
	onRead?: (path: string[], row: number) => void,
): TemplateReads {
	const paths = new Map<string, string[]>();
	const lists = new Map<string, string[]>();
	let images = false;
	const labels = new Map<string, string[]>();
	let badges = false;

	// `item` is the path of the enclosing loop; the parser allows `@item` only inside one.
	const visit = (nodes: readonly TemplateNode[], item: string[]): void => {
		const read = (path: ValuePath, row: string[] = []): string[] => {
			const base = path.scope === 'item' ? item : path.scope === 'row' ? row : [];
			const full = [...base, ...path.segments];

			paths.set(full.join('.'), full);
			onRead?.(full, base.length);

			return full;
		};
		const addList = (path: ValuePath): string[] => {
			const list = read(path);

			lists.set(list.join('.'), list);

			return list;
		};
		// `row` is the list a total or a `where` is on; its bare names are fields of each row.
		const walk = (expression: Expression, row: string[] = []): void => {
			switch (expression.kind) {
				case 'path':
					read(expression.path, row);
					break;
				case 'row':
					read({ scope: 'row', segments: expression.segments }, row);
					break;
				case 'negate':
				case 'round':
					walk(expression.term, row);
					break;
				case 'binary':
					walk(expression.left, row);
					walk(expression.right, row);
					break;
				case 'aggregate': {
					const list = addList(expression.list);

					if (expression.where !== null) test(expression.where, list);
					if (expression.term !== null) walk(expression.term, list);
				}
			}
		};
		const test = (condition: Condition, row: string[] = []): void => {
			for (const expression of conditionExpressions(condition)) walk(expression, row);
		};

		for (const node of nodes) {
			if (node.kind === 'value') {
				walk(node.expression);
				if (node.format?.helper === 'money' && typeof node.format.currency !== 'string') read(node.format.currency);
			}

			if (node.kind === 'label') {
				const field = read(node.path);

				labels.set(field.join('.'), field);
				badges ||= node.badge;
			}

			if (node.kind === 'image') {
				images = true;
				if ('path' in node.source) read(node.source.path);
			}

			if (node.kind === 'if') {
				test(node.condition);
				visit(node.consequent, item);
				visit(node.alternate ?? [], item);
			}

			if (node.kind === 'each') {
				const list = addList(node.path);

				if (node.where !== null) test(node.where, list);
				for (const key of node.sort ?? []) read({ scope: 'row', segments: key.segments }, list);

				visit(node.body, list);
				visit(node.blank ?? [], item);
				visit(node.alternate ?? [], item);
			}
		}
	};

	for (const nodes of templates) visit(nodes, []);

	return {
		paths: [...paths.values()],
		lists: [...lists.values()],
		...(images ? { images: true as const } : {}),
		...(labels.size > 0 && { labels: [...labels.values()] }),
		...(badges ? { badges: true as const } : {}),
	};
}
