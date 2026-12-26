import { conditionPaths } from './conditions.ts';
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

		for (const node of nodes) {
			if (node.kind === 'value') read(node.path);

			if (node.kind === 'if') {
				conditionPaths(node.condition).forEach(read);
				visit(node.consequent, item);
				visit(node.alternate ?? [], item);
			}

			if (node.kind === 'each') {
				const list = read(node.path);

				lists.set(list.join('.'), list);
				visit(node.body, list);
				visit(node.blank ?? [], item);
				visit(node.alternate ?? [], item);
			}
		}
	};

	for (const nodes of templates) visit(nodes, []);

	return { paths: [...paths.values()], lists: [...lists.values()] };
}
