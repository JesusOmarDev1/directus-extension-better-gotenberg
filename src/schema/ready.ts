/**
 * Readiness gate. It only ever reads: it tells the endpoint and the module
 * whether the generator may operate, and keeps the conflict list for the server
 * log. Conflict details never leave the server.
 */

import { planInstall } from './plan.ts';
import type { Conflict, ExistingSchema } from './plan.ts';
import { readExisting } from './read.ts';
import type { ReaderContext } from './read.ts';

export type Readiness = { ready: boolean; conflicts: Conflict[] };

export function assess(existing: ExistingSchema): Readiness {
	const plan = planInstall(existing);
	return { ready: plan.ready, conflicts: plan.conflicts };
}

export async function checkReadiness(context: ReaderContext): Promise<Readiness> {
	try {
		return assess(await readExisting(context));
	} catch {
		// Fail closed: an unreadable schema means the generator must not operate.
		return { ready: false, conflicts: [] };
	}
}
