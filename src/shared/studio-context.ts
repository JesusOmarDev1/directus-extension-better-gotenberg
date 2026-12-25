import { useCollection, useStores } from '@directus/extensions-sdk';
import { computed } from 'vue';
import type { StoresLike } from './notify.ts';
import { COLLECTION_TEMPLATE_FIELD, collectionActionHintKey, collectionActionState } from './collection-actions.ts';
import { templateAssignmentId } from './template-assignment.ts';
import { collectionConfigurationPath, isAdminUser } from './failure.ts';
import type { FailureStores } from './failure.ts';
import { resolveLocale, t } from './i18n/index.ts';
import type { MessageKey, MessageParams } from './i18n/index.ts';

/** What the item interface and the sidebar share: locale, stores and the collection's configuration. */
export function useStudioContext(collection: () => string) {
	const stores = useStores() as unknown as StoresLike;
	const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
	const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
	const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
	// The collection's own metadata decides whether the actions are offered (S3). The store
	// is reactive, so a saved toggle or assignment applies without reloading Studio.
	const { info: collectionInfo } = useCollection(computed(collection));
	const actionState = computed(() => collectionActionState(collectionInfo.value?.meta));
	const actionsAvailable = computed(() => actionState.value === 'enabled');
	const unavailableHint = computed(() => {
		const key = collectionActionHintKey(actionState.value);

		return key === null ? '' : ui(key);
	});
	const admin = computed(() => isAdminUser(stores as FailureStores));
	const configurationLink = computed(() => collectionConfigurationPath(collection()));
	const templateId = computed(() => templateAssignmentId((collectionInfo.value?.meta as Record<string, unknown> | null | undefined)?.[COLLECTION_TEMPLATE_FIELD]));
	/** A 404 means a cached app extension may be calling old routes, so it says to refresh (S15). */
	const withRefreshAdvisory = (message: string, status: number | null): string =>
		status === 404 ? `${message} ${ui('interface.refresh_advisory')}` : message;

	return { stores, locale, ui, actionsAvailable, unavailableHint, admin, configurationLink, templateId, withRefreshAdvisory };
}
