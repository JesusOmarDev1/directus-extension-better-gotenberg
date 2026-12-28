/**
 * Search inside the preview (S23): matching over the text of every page, and highlights on
 * the text layers that happen to be painted. No PDF.js here, so the engine chunk stays lazy.
 */

/** One PDF.js text item: its text and whether a line ends after it. */
export type TextItem = { str: string; eol: boolean };

/** The characters of one text item covered by a match, as offsets into its `str`. */
export type MatchPart = { item: number; start: number; end: number };

export type SearchMatch = { page: number; parts: MatchPart[] };

/** The most text a search keeps, counting one character per item on top of its own. */
export const MAX_SEARCH_CHARS = 2_000_000;

/**
 * The text of the leading pages that fit in `MAX_SEARCH_CHARS`; `null` once the preview
 * is no longer current.
 */
export async function readSearchPages(
	count: number,
	read: (page: number) => Promise<TextItem[]>,
	stillCurrent: () => boolean,
): Promise<{ pages: TextItem[][]; truncated: boolean } | null> {
	const pages: TextItem[][] = [];
	let size = 0;

	for (let page = 1; page <= count; page += 1) {
		const items = await read(page);
		if (!stillCurrent()) return null;

		for (const item of items) size += item.str.length + 1;
		if (size > MAX_SEARCH_CHARS) return { pages, truncated: true };

		pages.push(items);
	}

	return { pages, truncated: false };
}

/** Case- and accent-insensitive form of a text. */
export function foldText(value: string): string {
	return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * The folded text of one page with the origin of every folded character. Items are joined as
 * they are written, a line end counts as a space and runs of spaces count once.
 */
function foldPage(items: TextItem[]): { text: string; origins: (MatchPart | null)[] } {
	let text = '';
	const origins: (MatchPart | null)[] = [];
	const push = (folded: string, origin: MatchPart | null): void => {
		for (let index = 0; index < folded.length; index += 1) {
			text += folded[index];
			origins.push(origin);
		}
	};
	const space = (origin: MatchPart | null): void => {
		if (!text.endsWith(' ')) push(' ', origin);
	};

	for (const [item, { str, eol }] of items.entries()) {
		let start = 0;

		for (const character of str) {
			const end = start + character.length;
			const folded = foldText(character);
			const previous = origins[origins.length - 1];

			if (folded === '') {
				// A combining mark belongs to the letter before it.
				if (previous && previous.item === item) previous.end = end;
			} else if (/^\s+$/.test(folded)) {
				space({ item, start, end });
			} else {
				push(folded, { item, start, end });
			}

			start = end;
		}

		if (eol) space(null);
	}

	return { text, origins };
}

/** Every match of `query` in document order; `pages[0]` is page 1. */
export function findMatches(pages: TextItem[][], query: string): SearchMatch[] {
	const needle = foldText(query).replace(/\s+/g, ' ').trim();
	if (needle === '') return [];

	const matches: SearchMatch[] = [];

	for (const [index, items] of pages.entries()) {
		const { text, origins } = foldPage(items);

		for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
			const parts: MatchPart[] = [];

			for (const origin of origins.slice(at, at + needle.length)) {
				if (!origin) continue;
				const last = parts[parts.length - 1];
				if (last && last.item === origin.item) last.end = origin.end;
				else parts.push({ ...origin });
			}

			if (parts.length > 0) matches.push({ page: index + 1, parts });
		}
	}

	return matches;
}

/**
 * Rewrites the painted elements of one page so they carry exactly the given matches.
 * Each element names its item in `data-text-item`: PDF.js leaves empty items out of the page,
 * so the position in `elements` is not the item index. Answers the first mark of the current match, if painted.
 */
export function highlightMatches(
	elements: HTMLElement[],
	items: TextItem[],
	matches: SearchMatch[],
	current: SearchMatch | undefined,
): HTMLElement | null {
	const ranges = new Map<number, { part: MatchPart; current: boolean }[]>();
	let currentMark: HTMLElement | null = null;

	for (const match of matches) {
		for (const part of match.parts) {
			const list = ranges.get(part.item) ?? [];
			list.push({ part, current: match === current });
			ranges.set(part.item, list);
		}
	}

	for (const element of elements) {
		const item = Number(element.getAttribute('data-text-item'));
		const str = items[item]?.str ?? '';
		const list = ranges.get(item);
		const marked = element.children.length > 0;
		if (str === '' || (!list && !marked)) continue;

		const owner = element.ownerDocument;
		const nodes: Node[] = [];
		let done = 0;

		for (const range of list ?? []) {
			if (range.part.start > done) nodes.push(owner.createTextNode(str.slice(done, range.part.start)));
			const mark = owner.createElement('mark');
			mark.className = range.current ? 'search-hit current' : 'search-hit';
			mark.textContent = str.slice(range.part.start, range.part.end);
			if (range.current) currentMark ??= mark;
			nodes.push(mark);
			done = range.part.end;
		}

		if (done < str.length) nodes.push(owner.createTextNode(str.slice(done)));
		element.replaceChildren(...nodes);
	}

	return currentMark;
}
