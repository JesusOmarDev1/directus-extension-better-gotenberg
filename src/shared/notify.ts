/** The Directus app notifications store surface this bundle's toasts use (S42). */
export type NotificationsStore = {
	add(notification: { title: string; text?: string; type?: string; dialog?: boolean; alwaysShowText?: boolean }): unknown;
};

/**
 * The stores object `useStores()` injects: factories, not instances (verified against
 * the live 12.2.0 host), so the toast calls the factory and keeps the add call best
 * effort (S42).
 */
export type StoresLike = { useNotificationsStore?: () => NotificationsStore };

/** A best-effort toast: the host without the store or an incompatible shape stays silent. */
export function notifyToast(stores: StoresLike | null | undefined, title: string, text: string, type: 'success' | 'error' | 'warning'): void {
	try {
		const factory = stores?.useNotificationsStore;

		if (typeof factory !== 'function') return;

		const store = factory();

		if (typeof store?.add !== 'function') return;

		store.add({ title, text, type, alwaysShowText: true });
	} catch {
		// A host without the toast store keeps the inline status text as the only feedback.
	}
}
