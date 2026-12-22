import { normalizeTemplateValue } from '../collection-template/selection.ts';
import type { MessageKey } from './i18n/index.ts';

/**
 * The one Studio rule that decides whether the PDF Studio actions are offered for a
 * collection (S3).
 *
 * Both Studio entries read the collection's own metadata from the host collections store
 * — never a record, a template or the readiness gate — and ask this module. A collection
 * is offered the actions only when an administrator turned it on and its saved template
 * assignment is a valid id; anything else withholds the actions with a localized reason.
 *
 * The rule lives in Studio only: the endpoint never reads the toggle, so an API client
 * keeps its current behaviour (S3, "Solo en la UI de Directus").
 */

/** The native collection configuration keys read here (S2, S3). */
export const COLLECTION_ENABLED_FIELD = 'pdf_studio_enabled';
export const COLLECTION_TEMPLATE_FIELD = 'pdf_studio_template';

/** Why the actions are offered or withheld for one collection (S3). */
export type CollectionActionState = 'enabled' | 'disabled' | 'unassigned';

/**
 * The shared rule: the collection is turned on and its assignment is a valid template id.
 *
 * Missing or unreadable metadata fails closed as disabled, which is the documented default
 * (S2): a collection nobody enabled offers no action, and an enabled collection without a
 * valid assignment withholds them instead of offering a request the endpoint would refuse.
 */
export function collectionActionState(meta: unknown): CollectionActionState {
	const config = meta !== null && typeof meta === 'object' ? (meta as Record<string, unknown>) : null;

	if (!config || config[COLLECTION_ENABLED_FIELD] !== true) return 'disabled';

	return normalizeTemplateValue(config[COLLECTION_TEMPLATE_FIELD]) === null ? 'unassigned' : 'enabled';
}

/** The catalog key of the explanation shown where the actions are withheld; null when they run. */
export function collectionActionHintKey(state: CollectionActionState): MessageKey | null {
	if (state === 'enabled') return null;

	return state === 'disabled' ? 'interface.collection_disabled' : 'interface.collection_unassigned';
}
