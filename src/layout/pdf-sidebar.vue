<template>
	<details v-if="visible" ref="sectionRoot" class="pdf-collection-sidebar">
		<summary>
			<svg class="pdf-section-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8.5 7.5c0 .83-.67 1.5-1.5 1.5H9v2H7.5V7H10c.83 0 1.5.67 1.5 1.5v1zm5 2c0 .83-.67 1.5-1.5 1.5h-2.5V7H15c.83 0 1.5.67 1.5 1.5v3zm4-3H19v1h1.5V11H19v2h-1.5V7h3v1.5zM9 9.5h1v-1H9v1zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm10 5.5h1v-3h-1v3z"/></svg>
			<span class="pdf-section-title">{{ ui('layout.pdf.title') }}</span>
			<svg class="pdf-section-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
		</summary>
		<div class="pdf-section-body" :aria-busy="busy !== null">
			<p v-if="unavailableHint" class="pdf-hint" role="status">{{ unavailableHint }}</p>
			<p v-if="selectedIds.length === 0" class="pdf-hint">{{ ui('layout.pdf.hint') }}</p>
			<template v-else>
				<p class="pdf-hint">{{ ui('layout.pdf.selected', { count: selectedIds.length }) }}</p>
				<p v-if="selectedIds.length === 1" class="pdf-hint">{{ ui('layout.pdf.output_single') }}</p>
				<template v-else>
					<p class="pdf-hint">{{ ui('layout.pdf.output_merged') }}</p>
					<p class="pdf-hint">{{ ui('layout.pdf.output_zip', { count: selectedIds.length }) }}</p>
				</template>
			</template>
			<p v-if="overCeiling" role="alert">{{ ui('layout.pdf.batch_too_large', { count: selectedIds.length, maximum: MAX_BATCH_RECORDS }) }}</p>
			<button type="button" :disabled="!canRun('merged')" @click="run('merged')">
				{{ selectedIds.length > 1 ? ui('layout.pdf.merge') : ui('layout.pdf.download') }}
			</button>
			<button type="button" class="secondary" :disabled="!canRun('zip')" @click="run('zip')">
				{{ ui('layout.pdf.zip') }}
			</button>
			<p v-if="selectedIds.length > 0 && selectedIds.length < 2 && !overCeiling" class="pdf-hint">{{ ui('layout.pdf.zip_hint') }}</p>
			<p v-if="busy !== null" role="status">{{ ui('interface.generating_pdf') }}</p>
			<p v-if="error" role="alert">{{ error }}</p>
			<!--
				The advanced settings live inside the PDF section (S41): one section for the
				whole bundle instead of two, matching the native sections' one-section-one-job
				pattern. The plain form controls are the same the download actions use, because
				the `v-*` library could not be confirmed as registered on the supported hosts.
			-->
			<hr class="pdf-advanced-divider" />
			<details class="pdf-advanced" @toggle="onAdvancedToggle">
		<summary>
			<svg class="pdf-section-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.5.42l-.36 2.54c-.57.24-1.11.55-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L2.7 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.05.3-.07.62-.07.94s.02.64.07.94L2.82 14.1a.5.5 0 0 0-.12.64l1.92 3.32c.13.23.4.32.61.22l2.39-.96c.5.39 1.05.7 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.8a.5.5 0 0 0 .49-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96c.23.09.49 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>
			<span class="pdf-advanced-title">{{ advanced('layout.pdf.advanced.title') }}</span>
			<svg class="pdf-section-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
		</summary>
		<div class="pdf-section-body" :aria-busy="advancedLoading || advancedPending">
			<p v-if="advancedLoading" role="status">{{ advanced('layout.pdf.advanced.loading') }}</p>
			<p v-else-if="!advancedAvailable" class="pdf-hint" role="alert">{{ advanced('layout.pdf.advanced.unavailable') }}</p>
			<template v-else>
				<fieldset class="pdf-advanced-group">
					<legend>{{ advanced('layout.pdf.advanced.color_mode') }}</legend>
					<div class="pdf-color-options">
						<label class="pdf-color-option">
							<input v-model="advancedSettings.colorMode" class="pdf-color-input" type="radio" :name="`${instanceId}-color-mode`" value="color" :disabled="advancedPending" />
							<span class="pdf-color-label">{{ advanced('layout.pdf.advanced.color') }}</span>
						</label>
						<label class="pdf-color-option">
							<input v-model="advancedSettings.colorMode" class="pdf-color-input" type="radio" :name="`${instanceId}-color-mode`" value="gray" :disabled="advancedPending" />
							<span class="pdf-color-label">{{ advanced('layout.pdf.advanced.gray') }}</span>
						</label>
					</div>
					<p class="pdf-hint">{{ advanced('layout.pdf.advanced.color_hint') }}</p>
				</fieldset>
				<label class="pdf-switch-row">
					<span class="pdf-switch-copy">
						<span :id="`${instanceId}-optimize-label`" class="pdf-advanced-label">{{ advanced('layout.pdf.advanced.optimize') }}</span>
						<span :id="`${instanceId}-optimize-hint`" class="pdf-hint">{{ advanced('layout.pdf.advanced.optimize_hint') }}</span>
					</span>
					<span class="pdf-switch-control">
						<input
							v-model="advancedSettings.optimize"
							class="pdf-switch-input"
							type="checkbox"
							role="switch"
							:aria-checked="advancedSettings.optimize ? 'true' : 'false'"
							:aria-labelledby="`${instanceId}-optimize-label`"
							:aria-describedby="`${instanceId}-optimize-hint`"
							:disabled="advancedPending"
						/>
						<span class="pdf-switch-track" aria-hidden="true"><span class="pdf-switch-thumb"></span></span>
					</span>
				</label>
				<details v-if="advancedSettings.optimize" class="pdf-advanced-passes">
					<summary class="pdf-passes-summary">
						<span class="pdf-passes-title">{{ advanced('layout.pdf.advanced.passes') }}</span>
						<span class="pdf-passes-count" aria-live="polite">{{ activePassesSummary }}</span>
						<svg class="pdf-passes-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
					</summary>
					<div class="pdf-passes-body">
						<label v-for="pass in ADVANCED_PASSES" :key="pass.field" class="pdf-advanced-option">
							<input v-model="advancedSettings.passes[pass.field]" type="checkbox" :disabled="advancedPending" />
							<span>{{ advanced(pass.key) }}</span>
						</label>
					</div>
				</details>
				<p v-if="advancedError" role="alert">{{ advancedError }}</p>
				<p v-else-if="advancedSaved" role="status">{{ advanced('layout.pdf.advanced.saved') }}</p>
				<button type="button" :disabled="!advancedSaveAllowed" @click="saveAdvanced">
					{{ advanced('layout.pdf.advanced.save') }}
				</button>
			</template>
		</div>
				</details>
			</div>
	</details>
</template>

<script lang="ts">
import { useApi, useCollection, useExtensions, useStores } from '@directus/extensions-sdk';
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from '../shared/http/errors.ts';
import { collectionActionHintKey, collectionActionState } from '../shared/collection-actions.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { notifyToast } from '../interface/actions.ts';
import type { StoresLike } from '../interface/actions.ts';
import {
	AdvancedSettingsError,
	advancedCopy,
	advancedPassesSummary,
	advancedSettingsDirty,
	advancedSettingsForm,
	canSaveAdvancedSettings,
	CollectionDocumentError,
	dedupeLayoutsById,
	exceedsBatchCeiling,
	loadAdvancedSettings,
	requestCollectionDocument,
	saveAdvancedSettings,
	triggerDownload,
} from './actions.ts';
import type {
	AdvancedCopyKey,
	AdvancedPasses,
	AdvancedSettings,
	CollectionApiClient,
	CollectionDocumentOutput,
} from './actions.ts';

/**
 * The five optimizer passes as the panel lists them, in the order the engine reads them (S33).
 */
const ADVANCED_PASSES: readonly { field: keyof AdvancedPasses; key: AdvancedCopyKey }[] = [
	{ field: 'objectStreams', key: 'layout.pdf.advanced.pass_object_streams' },
	{ field: 'dedup', key: 'layout.pdf.advanced.pass_dedup' },
	{ field: 'recompressImages', key: 'layout.pdf.advanced.pass_recompress_images' },
	{ field: 'compressStreams', key: 'layout.pdf.advanced.pass_compress_streams' },
	{ field: 'subsetFonts', key: 'layout.pdf.advanced.pass_subset_fonts' },
];

/** How long the saved confirmation stays on screen, in milliseconds. */
const SAVED_CONFIRMATION_MS = 3000;

export default defineComponent({
	props: {
		collection: { type: String, default: null },
		selection: { type: Array, default: () => [] },
	},
	setup(props) {
		const api = useApi();
		const stores = useStores() as unknown as StoresLike;
		const instanceId = `pdf-studio-sidebar-${useId().replace(/:/g, '-')}`;
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
		const advanced = (key: AdvancedCopyKey): string => advancedCopy(locale, key);
		const busy = ref<CollectionDocumentOutput | null>(null);
		const error = ref('');
		let runRequestId = 0;
		const advancedSettings = ref<AdvancedSettings>(advancedSettingsForm(null));
		const advancedBaseline = ref<AdvancedSettings>(advancedSettingsForm(null));
		const advancedLoading = ref(true);
		const advancedAvailable = ref(false);
		const advancedPending = ref(false);
		const advancedError = ref('');
		const advancedSaved = ref(false);
		let advancedToken = 0;
		const advancedLoadedOnce = ref(false);
		let savedTimer: number | null = null;
		const sectionRoot = ref<HTMLDetailsElement | null>(null);
		let sidebarObserver: MutationObserver | null = null;

		// The sidebar extension reuses the tabular layout id to join the native sidebar.
		// Keep the native layout config and hide the duplicate extension entry (S43).
		try {
			const { layouts } = useExtensions();

			watch(layouts, (value) => dedupeLayoutsById(value), { immediate: true });
		} catch {
			// Layout listing is a host UI detail; the sidebar actions still work without it.
		}

		const visible = computed(() => typeof props.collection === 'string' && props.collection !== '' && !props.collection.startsWith('directus_'));
		// The collection's own metadata decides whether the download actions are offered (S3);
		// the store is reactive, so a saved toggle or assignment applies without reopening the
		// section. The section itself stays visible because it also hosts the advanced settings.
		const { info: collectionInfo } = useCollection(computed(() => (typeof props.collection === 'string' ? props.collection : '')));
		const actionState = computed(() => collectionActionState(collectionInfo.value?.meta));
		const actionsAvailable = computed(() => actionState.value === 'enabled');
		const unavailableHint = computed(() => {
			const key = collectionActionHintKey(actionState.value);

			return key === null ? '' : ui(key);
		});
		const selectedIds = computed(() =>
			(Array.isArray(props.selection) ? props.selection : [])
				.map((key) => String(key).trim())
				.filter((key) => key !== ''),
		);
		const overCeiling = computed(() => exceedsBatchCeiling(selectedIds.value.length));

		// A collection or selection change invalidates any in-flight download and clears its
		// busy state so a late result or finally from the old context cannot win.
		watch(
			() => [visible.value, props.collection] as const,
			() => {
				runRequestId += 1;
				busy.value = null;
				error.value = '';
			},
			{ immediate: true, flush: 'sync' },
		);

		watch(selectedIds, () => {
			runRequestId += 1;
			busy.value = null;
			error.value = '';
		}, { flush: 'sync' });

		const advancedDirty = computed(() => advancedSettingsDirty(advancedBaseline.value, advancedSettings.value));
		const activePassesSummary = computed(() => advancedPassesSummary(locale, advancedSettings.value.passes));
		const advancedSaveAllowed = computed(() => canSaveAdvancedSettings({
			loading: advancedLoading.value,
			available: advancedAvailable.value,
			dirty: advancedDirty.value,
			pending: advancedPending.value,
		}));

		// The advanced panel loads its settings when first opened (S41): the download
		// actions render without waiting for the singleton read. A failed first load is
		// retried when the user closes and reopens the panel.
		function onAdvancedToggle(event: Event): void {
			if (!(event.target as HTMLDetailsElement).open || advancedLoadedOnce.value) return;
			void loadAdvanced();
		}

		/**
		 * Reads the settings singleton for the advanced panel (S35).
		 *
		 * A failed read or a missing row leaves the panel disabled with an explanation; the
		 * download actions beside it keep working because the row is not their precondition.
		 */
		async function loadAdvanced(): Promise<void> {
			const token = ++advancedToken;
			advancedLoading.value = true;
			advancedError.value = '';
			advancedSaved.value = false;

			const loaded = await loadAdvancedSettings(api as unknown as CollectionApiClient);
			if (token !== advancedToken) return;

			advancedAvailable.value = loaded !== null;
			if (loaded !== null) advancedLoadedOnce.value = true;
			advancedSettings.value = advancedSettingsForm(loaded);
			advancedBaseline.value = advancedSettingsForm(loaded);
			advancedLoading.value = false;
		}

		function showSavedConfirmation(): void {
			advancedSaved.value = true;
			if (savedTimer !== null) window.clearTimeout(savedTimer);
			savedTimer = window.setTimeout(() => {
				advancedSaved.value = false;
				savedTimer = null;
			}, SAVED_CONFIRMATION_MS);
		}

		/**
		 * Writes the advanced settings to the singleton row (S35).
		 *
		 * The controls stay usable after a refusal, so a caller who is granted the write
		 * permission can retry without reloading, and the failure keeps both the API status'
		 * meaning (a 404 gets the refresh advisory) and the localized cause.
		 */
		async function saveAdvanced(): Promise<void> {
			if (!advancedSaveAllowed.value || advancedPending.value) return;

			advancedPending.value = true;
			advancedError.value = '';
			advancedSaved.value = false;
			const sent = advancedSettings.value;
			const baseline = advancedBaseline.value;

			try {
				await saveAdvancedSettings(api as unknown as CollectionApiClient, sent, baseline);
				advancedBaseline.value = { colorMode: sent.colorMode, optimize: sent.optimize, passes: { ...sent.passes } };
				showSavedConfirmation();
			} catch (cause) {
				const status = cause instanceof AdvancedSettingsError ? cause.status : apiFailureStatus(cause);
				const serverMessage = cause instanceof AdvancedSettingsError
					? cause.serverMessage
					: await extractApiErrorMessage(cause);
				const base = serverMessage ?? advanced('layout.pdf.advanced.save_failed');
				advancedError.value = status === 404 ? `${base} ${ui('interface.refresh_advisory')}` : base;
			} finally {
				advancedPending.value = false;
			}
		}

		/** Closes our sections the way the native sidebar closes its accordion on collapse (S44). */
		function closeSidebarSections(): void {
			const root = sectionRoot.value;

			if (!root) return;

			root.open = false;
			const advanced = root.querySelector<HTMLDetailsElement>('details.pdf-advanced');

			if (advanced) advanced.open = false;
		}

		function observeSidebarCollapse(): void {
			sidebarObserver?.disconnect();
			sidebarObserver = null;

			const panel = sectionRoot.value?.closest('.main-split');

			if (!panel) return;

			if (panel.classList.contains('sp-collapsed')) closeSidebarSections();

			sidebarObserver = new MutationObserver(() => {
				if (panel.classList.contains('sp-collapsed')) closeSidebarSections();
			});
			sidebarObserver.observe(panel, { attributes: true, attributeFilter: ['class'] });
		}

		watch(sectionRoot, observeSidebarCollapse, { flush: 'post' });
		onMounted(observeSidebarCollapse);

		onBeforeUnmount(() => {
			runRequestId += 1;
			advancedToken += 1;
			busy.value = null;
			if (savedTimer !== null) window.clearTimeout(savedTimer);
			sidebarObserver?.disconnect();
			sidebarObserver = null;
		});

		function canRun(output: CollectionDocumentOutput): boolean {
			if (!actionsAvailable.value) return false;
			if (busy.value !== null) return false;
			if (selectedIds.value.length === 0 || overCeiling.value) return false;
			if (output === 'zip' && selectedIds.value.length < 2) return false;

			return true;
		}

		async function run(output: CollectionDocumentOutput): Promise<void> {
			if (!canRun(output) || !props.collection) return;

			const requestId = ++runRequestId;
			busy.value = output;
			error.value = '';
			notifyToast(stores, 'PDF Studio', ui('interface.generating_pdf'), 'warning');

			try {
				const result = await requestCollectionDocument(api as unknown as CollectionApiClient, {
					collection: props.collection,
					ids: selectedIds.value,
					output,
					locale,
				});
				if (requestId !== runRequestId) return;
				notifyToast(stores, 'PDF Studio', ui('interface.downloaded', { filename: result.filename }), 'success');
				triggerDownload(result.blob, result.filename);
			} catch (cause) {
				if (requestId !== runRequestId) return;
				const status = cause instanceof CollectionDocumentError ? cause.status : apiFailureStatus(cause);
				const serverMessage = cause instanceof CollectionDocumentError ? cause.serverMessage : await extractApiErrorMessage(cause);
				if (requestId !== runRequestId) return;
				const base = serverMessage ?? ui('layout.pdf.failed');
				error.value = status === 404 ? `${base} ${ui('interface.refresh_advisory')}` : base;
				notifyToast(stores, 'PDF Studio', error.value, 'error');
			} finally {
				if (requestId === runRequestId) busy.value = null;
			}
		}

		return {
			instanceId,
			MAX_BATCH_RECORDS,
			visible,
			selectedIds,
			overCeiling,
			busy,
			error,
			actionsAvailable,
			unavailableHint,
			ui,
			canRun,
			run,
			ADVANCED_PASSES,
			advanced,
			advancedSettings,
			activePassesSummary,
			advancedLoading,
			advancedAvailable,
			advancedPending,
			advancedError,
			advancedSaved,
			advancedSaveAllowed,
			saveAdvanced,
			onAdvancedToggle,
			sectionRoot,
		};
	},
});
</script>

<style scoped>
.pdf-collection-sidebar {
	border-block: var(--theme--sidebar--section--border-width, 1px) solid var(--theme--sidebar--section--border-color, var(--theme--border-color, #e4e7ec));
}

.pdf-advanced {
	border-block-end: var(--theme--sidebar--section--border-width, 1px) solid var(--theme--sidebar--section--border-color, var(--theme--border-color, #e4e7ec));
}

.pdf-advanced-group {
	margin: 0;
	padding: 0;
	border: 0;
	display: flex;
	flex-direction: column;
	gap: 0.375rem;
}

.pdf-advanced-group legend {
	padding: 0;
	margin-block-end: 0.25rem;
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.875rem;
	font-weight: 600;
}

.pdf-advanced-option {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	cursor: pointer;
}

.pdf-advanced-option input[type='checkbox'],
.pdf-advanced-option input[type='radio'] {
	accent-color: var(--theme--primary, #6644ff);
	inline-size: 1rem;
	block-size: 1rem;
	margin: 0;
}

.pdf-color-options {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.25rem;
	padding: 0.25rem;
	border: 1px solid var(--theme--border-color, #e4e7ec);
	border-radius: var(--theme--border-radius, 6px);
	background: var(--theme--background-subdued, #f3f5f8);
}

.pdf-color-option {
	position: relative;
	display: block;
	min-inline-size: 0;
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.875rem;
	cursor: pointer;
}

.pdf-color-input {
	position: absolute;
	inset: 0;
	z-index: 1;
	inline-size: 100%;
	block-size: 100%;
	margin: 0;
	opacity: 0;
	cursor: pointer;
}

.pdf-color-label {
	display: flex;
	align-items: center;
	justify-content: center;
	min-block-size: 2rem;
	padding: 0.25rem 0.5rem;
	border: 1px solid transparent;
	border-radius: var(--theme--border-radius, 6px);
	color: inherit;
	font-weight: 500;
	text-align: center;
	overflow-wrap: anywhere;
	transition: background var(--fast, 125ms) var(--transition, ease), border-color var(--fast, 125ms) var(--transition, ease), color var(--fast, 125ms) var(--transition, ease);
}

.pdf-color-input:not(:disabled):hover + .pdf-color-label {
	color: var(--theme--foreground, #18202a);
}

.pdf-color-input:checked + .pdf-color-label {
	border-color: var(--theme--primary, #6644ff);
	background: var(--theme--primary, #6644ff);
	color: var(--theme--primary-foreground, #fff);
	font-weight: 600;
}

.pdf-color-input:focus-visible + .pdf-color-label {
	outline: 3px solid var(--theme--primary, #6644ff);
	outline-offset: 2px;
}

.pdf-color-input:disabled {
	cursor: not-allowed;
}

.pdf-color-input:disabled + .pdf-color-label {
	opacity: 0.58;
}

.pdf-switch-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.75rem;
	min-block-size: 2.75rem;
	cursor: pointer;
}

.pdf-switch-copy {
	display: flex;
	flex-direction: column;
	gap: 0.125rem;
	flex: 1 1 auto;
	min-inline-size: 0;
}

.pdf-advanced-label {
	color: var(--theme--foreground, #18202a);
	font-size: 0.875rem;
	font-weight: 600;
}

.pdf-switch-control {
	position: relative;
	display: block;
	flex: 0 0 auto;
	inline-size: 2.5rem;
	block-size: 1.5rem;
}

.pdf-switch-input {
	position: absolute;
	inset: 0;
	z-index: 1;
	inline-size: 100%;
	block-size: 100%;
	margin: 0;
	opacity: 0;
	cursor: pointer;
}

.pdf-switch-track {
	position: absolute;
	inset: 0;
	display: block;
	border-radius: 999px;
	background: var(--theme--border-color, #c5ccd6);
	transition: background var(--fast, 125ms) var(--transition, ease);
}

.pdf-switch-thumb {
	position: absolute;
	inset-block-start: 3px;
	inset-inline-start: 3px;
	display: block;
	inline-size: calc(1.5rem - 6px);
	block-size: calc(1.5rem - 6px);
	border-radius: 50%;
	background: #fff;
	box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
	transition: transform var(--fast, 125ms) var(--transition, ease);
}

.pdf-switch-input:checked + .pdf-switch-track {
	background: var(--theme--primary, #6644ff);
}

.pdf-switch-input:checked + .pdf-switch-track .pdf-switch-thumb {
	transform: translateX(1rem);
}

.pdf-switch-input:focus-visible + .pdf-switch-track {
	outline: 3px solid var(--theme--primary, #6644ff);
	outline-offset: 2px;
}

.pdf-switch-input:disabled {
	cursor: not-allowed;
}

.pdf-switch-input:disabled + .pdf-switch-track {
	opacity: 0.58;
}

.pdf-advanced-passes {
	border: 1px solid var(--theme--border-color, #e4e7ec);
	border-radius: var(--theme--border-radius, 6px);
	background: var(--theme--background-subdued, #f3f5f8);
}

.pdf-advanced .pdf-passes-summary {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.5rem;
	min-height: 2.25rem;
	padding: 0.375rem 0.625rem;
	cursor: pointer;
	list-style: none;
	color: var(--theme--foreground, #18202a);
	font-size: 0.875rem;
	font-weight: 600;
}

.pdf-passes-title {
	flex: 1 1 8rem;
	min-inline-size: 0;
	overflow-wrap: anywhere;
}

.pdf-passes-count {
	flex: 0 0 auto;
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.8125rem;
	font-weight: 500;
	white-space: nowrap;
}

.pdf-passes-chevron {
	flex: 0 0 auto;
	inline-size: 1rem;
	block-size: 1rem;
	transition: transform var(--fast, 125ms) var(--transition, ease);
}

.pdf-advanced-passes[open] .pdf-passes-chevron {
	transform: rotate(-90deg);
}

.pdf-passes-body {
	display: flex;
	flex-direction: column;
	gap: 0.375rem;
	padding: 0.5rem 0.625rem 0.625rem;
	border-block-start: 1px solid var(--theme--border-color, #e4e7ec);
}

summary {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	min-height: var(--sidebar-section-trigger-height, 46px);
	padding-inline: var(--sidebar-section-content-padding, 1.25rem);
	cursor: pointer;
	list-style: none;
	color: var(--theme--sidebar--section--toggle--foreground, var(--theme--foreground, #18202a));
	font-weight: 600;
}

summary::-webkit-details-marker {
	display: none;
}

.pdf-section-icon {
	inline-size: 1.25rem;
	block-size: 1.25rem;
	flex: 0 0 auto;
}

.pdf-section-title {
	flex: 1;
	font-size: 14px;
	font-weight: 600;
}

/*
 * Directus collapses the right sidebar to a 54px icon strip by adding `.sp-collapsed`
 * to the layout's `.main-split`. Native sections close and hide their whole body there;
 * ours are app-rendered `<details>`, so the script closes them and these fallback rules
 * hide the body, title and chevron and center the icon on the strip (S41, S44).
 */
.main-split.sp-collapsed .pdf-section-title,
.main-split.sp-collapsed .pdf-collection-sidebar > summary .pdf-section-chevron {
	display: none;
}

.main-split.sp-collapsed .pdf-collection-sidebar .pdf-section-body {
	display: none;
}

.main-split.sp-collapsed .pdf-collection-sidebar > summary {
	justify-content: center;
	gap: 0;
	padding-inline: 0;
}

.pdf-advanced-divider {
	inline-size: 100%;
	border: 0;
	border-block-start: var(--theme--sidebar--section--border-width, 1px) solid var(--theme--sidebar--section--border-color, var(--theme--border-color, #e4e7ec));
	margin: 0.25rem 0 0;
}

.pdf-advanced summary {
	min-height: 2.5rem;
	padding-inline: 0;
	gap: 0.5rem;
	font-size: 0.875rem;
}

.pdf-advanced-icon {
	inline-size: 1rem;
	block-size: 1rem;
}

.pdf-advanced-title {
	flex: 1;
	font-size: 0.875rem;
	font-weight: 600;
}

.pdf-advanced .pdf-section-body {
	padding: 0 0 0.25rem;
	gap: 0.5rem;
}

.pdf-section-chevron {
	inline-size: 1.25rem;
	block-size: 1.25rem;
	transition: transform var(--fast, 125ms) var(--transition, ease);
}

details[open] .pdf-section-chevron {
	transform: rotate(-90deg);
}

.pdf-section-body {
	display: flex;
	flex-direction: column;
	gap: 0.625rem;
	padding: 0 1.25rem 1.5rem;
}

.pdf-hint {
	margin: 0;
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.875rem;
}

label {
	color: var(--theme--foreground-subdued, #596579);
	font-size: 0.875rem;
}

button {
	min-height: 2.5rem;
	padding: 0.5rem 0.875rem;
	border: 1px solid var(--theme--primary, #6644ff);
	border-radius: var(--theme--border-radius, 6px);
	background: var(--theme--primary, #6644ff);
	color: var(--theme--primary-foreground, #fff);
	font: inherit;
	font-weight: 600;
	cursor: pointer;
}

button.secondary {
	background: transparent;
	color: var(--theme--primary, #6644ff);
}

button:hover:not(:disabled) {
	filter: brightness(0.94);
}

button:disabled {
	cursor: not-allowed;
	opacity: 0.58;
}

button:focus-visible,
summary:focus-visible,
.pdf-advanced-option input:focus-visible {
	outline: 3px solid var(--theme--primary, #6644ff);
	outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
	.pdf-color-label,
	.pdf-switch-track,
	.pdf-switch-thumb,
	.pdf-passes-chevron {
		transition: none;
	}
}
</style>
