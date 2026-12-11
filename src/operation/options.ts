/**
 * The operation's option surface (S4, S5).
 *
 * Two values come from the triggering collection page, not from the editor here: the
 * collection the records belong to and the selected ids. Both accept a Flow token
 * (`{{ $trigger }}`), which may be a plain id array or a payload carrying
 * `{ collection, ids }`. Nothing else needs a dynamic query, which is why the options
 * stay static (L2).
 */

/** One folder per run, named from the clock so runs never share a folder (S5). */
export function runFolderName(now: Date): string {
	return `run-${now.toISOString().replace(/[:.]/g, '-')}`;
}

export type ParsedIds = {
	/** A collection carried by the trigger payload, when it has one. */
	collection: string | null;
	ids: string[];
};

/**
 * Reads the record ids from whatever the Flow mapped into the `ids` option: an array,
 * a JSON document, a comma separated list, or a trigger payload object. Blanks and
 * repeats are dropped; selection order is kept.
 */
export function parseRecordIds(value: unknown): ParsedIds {
	const seen = new Set<string>();
	const ids: string[] = [];
	let collection: string | null = null;

	const push = (raw: unknown): void => {
		if (raw === null || raw === undefined) return;

		const id = String(raw).trim();

		if (id === '' || seen.has(id)) return;

		seen.add(id);
		ids.push(id);
	};

	const visit = (node: unknown, depth: number): void => {
		if (depth > 3 || node === null || node === undefined) return;

		if (Array.isArray(node)) {
			for (const item of node) {
				if (item !== null && typeof item === 'object') visit(item, depth + 1);
				else push(item);
			}

			return;
		}

		if (typeof node === 'string') {
			const text = node.trim();

			if (text === '') return;

			if (text.startsWith('[') || text.startsWith('{')) {
				try {
					visit(JSON.parse(text), depth + 1);

					return;
				} catch {
					// Not JSON after all: fall through to the comma separated form.
				}
			}

			for (const part of text.split(',')) push(part);

			return;
		}

		if (typeof node === 'object') {
			const payload = node as Record<string, unknown>;
			const named = payload.collection;

			if (typeof named === 'string' && named.trim() !== '') collection = named.trim();

			if (payload.ids !== undefined) {
				visit(payload.ids, depth + 1);

				return;
			}

			if (payload.keys !== undefined) visit(payload.keys, depth + 1);
		}
	};

	visit(value, 0);

	return { collection, ids };
}
