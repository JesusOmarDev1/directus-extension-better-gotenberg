/**
 * A translated field is read from one row of its list (S15). The caller, who knows the
 * schema and the active language, marks such a list; the list itself stays a list, so
 * loops, counts and index paths see every row.
 */
export const ACTIVE_ROW = Symbol('active translation');

/** What the next segment is read from: the active row, when a marked list has no such member. */
export function memberOf(value: unknown, segment: string): unknown {
	if (!Array.isArray(value) || Object.hasOwn(value, segment) || /^\d+$/.test(segment)) return value;

	const active = (value as { [ACTIVE_ROW]?: () => unknown })[ACTIVE_ROW];

	return active === undefined ? value : active();
}
