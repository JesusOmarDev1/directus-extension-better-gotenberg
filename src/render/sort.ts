import type { BigNumber } from 'bignumber.js';
import { toDecimal } from './decimal.ts';
import { TemplateError, TEMPLATE_VALUE } from './errors.ts';
import type { TemplatePosition } from './errors.ts';
import { usableLocale } from './format.ts';
import type { SortKey } from './syntax.ts';

/** Ascending, numbers come before text and text before booleans; empty values are always last. */
type Value =
	| { rank: 0; value: BigNumber }
	| { rank: 1; value: string }
	| { rank: 2; value: number }
	| null;

/** A sorted copy of the rows. Equal rows keep the order the record has them in. */
export function sortRows(
	rows: unknown[],
	keys: SortKey[],
	locale: string,
	read: (row: unknown, segments: string[]) => unknown,
	position: TemplatePosition,
): unknown[] {
	const collator = new Intl.Collator(usableLocale(locale));
	// Every key of every row is read first, so a missing field fails whatever the order.
	const decorated = rows.map((row) => ({ row, values: keys.map((key) => sortValue(read(row, key.segments), position)) }));

	decorated.sort((a, b) => {
		for (const [index, key] of keys.entries()) {
			const left = a.values[index];
			const right = b.values[index];

			if (left === null || right === null) {
				if (left === right) continue;

				return left === null ? 1 : -1;
			}

			let order: number = left.rank - right.rank;

			if (order === 0) {
				if (left.rank === 0) order = left.value.comparedTo(right.value as BigNumber) as number;
				else if (left.rank === 1) order = collator.compare(left.value, right.value as string);
				else order = left.value - (right.value as number);
			}

			if (order !== 0) return key.descending ? -order : order;
		}

		return 0;
	});

	return decorated.map((entry) => entry.row);
}

function sortValue(value: unknown, position: TemplatePosition): Value {
	if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
	if (typeof value === 'boolean') return { rank: 2, value: Number(value) };

	const number = toDecimal(value);

	if (number !== null) return { rank: 0, value: number };
	if (typeof value === 'string') return { rank: 1, value };

	throw new TemplateError(TEMPLATE_VALUE, 'sort needs a number, text or boolean', position);
}
