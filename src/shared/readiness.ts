/**
 * The readiness gate.
 *
 * Initialization runs from the hook, but the operation and the endpoint read the
 * result, so the state must be one value per API process — and one value per process
 * even if the bundler splits the three entries into separate chunks or loads the
 * module twice. It therefore lives on `globalThis` under a registered symbol rather
 * than in a module-local variable:
 *
 * ```ts
 * if (!isReady()) throw notReady(getFailure());
 * ```
 *
 * The gate starts closed, so a process that never ran initialization fails closed.
 */

/** Detail reported while initialization has never completed in this process. */
const PENDING = 'schema initialization has not completed in this process.';

/** The per-process gate, keyed on the global object so every entry sees the same one. */
const GATE_KEY = Symbol.for('pdf-studio.readiness.gate');

type GateState = { ready: boolean; failure: string };

const host = globalThis as unknown as Record<symbol, GateState | undefined>;

function gate(): GateState {
	const current = host[GATE_KEY];

	if (current) return current;

	const created: GateState = { ready: false, failure: PENDING };

	host[GATE_KEY] = created;

	return created;
}

/** True only after an initialization pass completed without a conflict or an error. */
export function isReady(): boolean {
	return gate().ready;
}

/**
 * The detail to report while `isReady()` is false: the exact conflict or error text
 * of the last pass. While the gate is open it holds the baseline pending text.
 */
export function getFailure(): string {
	return gate().failure;
}

/** Records a completed pass and opens the gate. */
export function markReady(): void {
	const current = gate();

	current.ready = true;
	current.failure = PENDING;
}

/** Records why the last pass did not complete. The generator stays unavailable. */
export function markFailed(detail: string): void {
	const current = gate();

	current.ready = false;
	current.failure = detail;
}

/** Returns the gate to its pre-initialization state. Used by tests. */
export function resetReadiness(): void {
	const current = gate();

	current.ready = false;
	current.failure = PENDING;
}
