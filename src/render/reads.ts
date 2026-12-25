import { conditionExpressions } from './conditions.ts';
import type { Expression } from './expression.ts';
import type { TemplateNode, ValuePath } from './syntax.ts';

/** What compiled templates read from a record, as path segments from its root. */
export type TemplateReads = {
	/** Every path a marker reads, `@item` paths resolved against their loop. */
	paths: string[][];
	/** The paths a loop repeats over. */
	lists: string[][];
};

export function templateReads(templates: readonly (readonly TemplateNode[])[]): TemplateReads {
	const paths = new Map<string, string[]>();
	const lists = new Map<string, string[]>();

	// `item` is the path of the enclosing loop; the parser allows `@item` only inside one.
	const visit = (nodes: readonly TemplateNode[], item: string[]): void => {
		const read = (path: ValuePath): string[] => {
			const full = path.scope === 'item' ? [...item, ...path.segments] : path.segments;

			paths.set(full.join('.'), full);

			return full;
		};
		const addList = (path: ValuePath): string[] => {
			const list = read(path);

			lists.set(list.join('.'), list);

			return list;
		};
		// `row` is the list an aggregate is on; its bare names are fields of each row.
		const walk = (expression: Expression, row: string[] = []): void => {
			switch (expression.kind) {
				case 'path':
					read(expression.path);
					break;
				case 'row':
					read({ scope: 'root', segments: [...row, ...expression.segments] });
					break;
				case 'negate':
					walk(expression.term, row);
					break;
				case 'binary':
					walk(expression.left, row);
					walk(expression.right, row);
					break;
				case 'aggregate': {
					const list = addList(expression.list);

					if (expression.term !== null) walk(expression.term, list);
				}
			}
		};

		for (const node of nodes) {
			if (node.kind === 'value') walk(node.expression);

			if (node.kind === 'if') {
				for (const expression of conditionExpressions(node.condition)) walk(expression);
				visit(node.consequent, item);
				visit(node.alternate ?? [], item);
			}

			if (node.kind === 'each') {
				const list = addList(node.path);

				visit(node.body, list);
				visit(node.blank ?? [], item);
				visit(node.alternate ?? [], item);
			}
		}
	};

	for (const nodes of templates) visit(nodes, []);

	return { paths: [...paths.values()], lists: [...lists.values()] };
}
