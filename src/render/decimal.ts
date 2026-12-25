import { BigNumber } from 'bignumber.js';

/**
 * The exact decimals of conditions and calculations. An isolated clone, so no other code
 * can change how templates divide. `+`, `-` and `*` are exact; only a quotient is cut.
 */
export const Decimal = BigNumber.clone({ DECIMAL_PLACES: 40, ROUNDING_MODE: BigNumber.ROUND_HALF_UP });

/** A number, or a string written as a plain decimal; `null` for anything else. */
export function toDecimal(value: unknown): BigNumber | null {
	if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return null;

	const text = String(value);

	// Only a JavaScript number prints an exponent of its own; in a string it is text.
	const plain = typeof value === 'string' ? /^-?\d+(?:\.\d+)?$/ : /^-?\d+(?:\.\d+)?(?:e[+-]\d+)?$/;

	return plain.test(text) ? new Decimal(text) : null;
}
