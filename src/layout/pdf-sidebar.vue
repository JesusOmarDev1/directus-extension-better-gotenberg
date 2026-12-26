<template>
	<details v-if="visible" ref="sectionRoot" class="pdf-collection-sidebar">
		<summary>
			<svg class="pdf-section-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8.5 7.5c0 .83-.67 1.5-1.5 1.5H9v2H7.5V7H10c.83 0 1.5.67 1.5 1.5v1zm5 2c0 .83-.67 1.5-1.5 1.5h-2.5V7H15c.83 0 1.5.67 1.5 1.5v3zm4-3H19v1h1.5V11H19v2h-1.5V7h3v1.5zM9 9.5h1v-1H9v1zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm10 5.5h1v-3h-1v3z"/></svg>
			<span class="pdf-section-title">{{ ui('layout.pdf.title') }}</span>
			<svg class="pdf-section-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
		</summary>
		<div class="pdf-section-body" :aria-busy="busy !== null">
			<p v-if="unavailableHint" class="pdf-hint" role="status">{{ unavailableHint }}</p>
			<v-button v-if="unavailableHint && admin" class="pdf-action" full-width secondary :to="configurationLink">
				{{ ui('failure.configure_collection') }}
			</v-button>
			<p class="pdf-status" role="status">{{ statusLine }}</p>
			<p v-if="overCeiling" role="alert">{{ ui('layout.pdf.batch_too_large', { count: selectedIds.length, maximum: batchLimit }) }}</p>
			<v-button class="pdf-action" full-width :disabled="!canRun('merged')" @click="run('merged')">
				{{ selectedIds.length > 1 ? ui('layout.pdf.merge') : ui('layout.pdf.download') }}
			</v-button>
			<v-button class="pdf-action" full-width outlined :disabled="!canRun('zip')" @click="run('zip')">
				{{ ui('layout.pdf.zip') }}
			</v-button>
			<p v-if="zipNeedsMore" class="pdf-hint">{{ ui('layout.pdf.zip_hint') }}</p>
			<failure-state
				v-if="error && failure"
				compact
				:failure="failure"
				:message="error"
				:collection="collection"
				:ids="failedIds"
				:template-id="templateId"
				@retry="run(failedOutput, failedIds)"
				@exclude="downloadOthers"
			/>
			<p v-else-if="error" role="alert">{{ error }}</p>
			<!--
				The advanced settings live inside the PDF section (S41): one section for the
				whole bundle instead of two, matching the native sections' one-section-one-job
				pattern. Controls are the Directus `v-*` components (S20); the disclosures stay
				`<details>` because `v-detail` does not report its expanded state.
			-->
			<hr class="pdf-advanced-divider" />
			<details class="pdf-advanced" @toggle="onAdvancedToggle">
		<summary>
			<svg class="pdf-section-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.5.42l-.36 2.54c-.57.24-1.11.55-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L2.7 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.05.3-.07.62-.07.94s.02.64.07.94L2.82 14.1a.5.5 0 0 0-.12.64l1.92 3.32c.13.23.4.32.61.22l2.39-.96c.5.39 1.05.7 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.8a.5.5 0 0 0 .49-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96c.23.09.49 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>
			<span class="pdf-advanced-heading">
				<span class="pdf-advanced-title">{{ ui('layout.pdf.advanced.title') }}</span>
				<span class="pdf-advanced-subtitle" :class="subtitleState && `is-${subtitleState}`">{{ subtitle }}</span>
			</span>
			<svg class="pdf-section-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
		</summary>
		<div class="pdf-section-body" :aria-busy="advancedLoading || advancedPending">
			<p class="pdf-note">{{ ui('layout.pdf.advanced.applies_all') }}</p>
			<p v-if="advancedLoading" role="status">{{ ui('layout.pdf.advanced.loading') }}</p>
			<p v-else-if="!advancedAvailable" class="pdf-warning" role="alert">{{ ui('layout.pdf.advanced.unavailable') }}</p>
			<template v-else>
				<fieldset class="pdf-advanced-group">
					<legend>{{ ui('layout.pdf.advanced.color_mode') }}</legend>
					<div class="pdf-color-options">
						<v-radio
							v-model="advancedSettings.colorMode"
							class="pdf-color-option"
							block
							value="color"
							:label="ui('layout.pdf.advanced.color')"
							:aria-label="ui('layout.pdf.advanced.color')"
							:disabled="advancedPending"
						/>
						<v-radio
							v-model="advancedSettings.colorMode"
							class="pdf-color-option"
							block
							value="gray"
							:label="ui('layout.pdf.advanced.gray')"
							:aria-label="ui('layout.pdf.advanced.gray')"
							:disabled="advancedPending"
						/>
						<v-radio
							v-model="advancedSettings.colorMode"
							class="pdf-color-option"
							block
							value="cmyk"
							:label="ui('layout.pdf.advanced.cmyk')"
							:aria-label="ui('layout.pdf.advanced.cmyk')"
							:disabled="advancedPending"
						/>
						<v-radio
							v-model="advancedSettings.colorMode"
							class="pdf-color-option"
							block
							value="rgb"
							:label="ui('layout.pdf.advanced.rgb')"
							:aria-label="ui('layout.pdf.advanced.rgb')"
							:disabled="advancedPending"
						/>
					</div>
				</fieldset>
				<v-checkbox
					v-model="advancedSettings.optimize"
					class="pdf-optimize"
					:label="ui('layout.pdf.advanced.optimize')"
					:aria-label="ui('layout.pdf.advanced.optimize')"
					:aria-checked="advancedSettings.optimize ? 'true' : 'false'"
					:aria-describedby="`${instanceId}-optimize-hint`"
					:disabled="advancedPending"
				/>
				<p :id="`${instanceId}-optimize-hint`" class="pdf-hint">{{ ui('layout.pdf.advanced.optimize_hint') }}</p>
				<details v-if="advancedSettings.optimize" class="pdf-advanced-passes">
					<summary class="pdf-passes-summary">
						<span class="pdf-passes-title">{{ ui('layout.pdf.advanced.passes') }}</span>
						<span class="pdf-passes-count">{{ activePassesSummary }}</span>
						<svg class="pdf-passes-chevron" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
					</summary>
					<div class="pdf-passes-body">
						<v-checkbox
							v-for="pass in ADVANCED_PASSES"
							:key="pass.field"
							v-model="advancedSettings.passes[pass.field]"
							class="pdf-advanced-option"
							:label="ui(pass.key)"
							:aria-label="ui(pass.key)"
							:aria-checked="advancedSettings.passes[pass.field] ? 'true' : 'false'"
							:disabled="advancedPending"
						/>
					</div>
				</details>
				<p v-if="advancedError" role="alert">{{ advancedError }}</p>
				<div class="pdf-save-row">
					<span class="pdf-save-state" :class="`is-${saveState}`" role="status">{{ ui(`layout.pdf.advanced.state_${saveState}`) }}</span>
					<v-button class="pdf-action pdf-save" :disabled="!advancedSaveAllowed" @click="saveAdvanced">
						{{ ui('layout.pdf.advanced.save') }}
					</v-button>
				</div>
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
import { COLLECTION_TEMPLATE_FIELD, collectionActionHintKey, collectionActionState } from '../shared/collection-actions.ts';
import FailureState from '../shared/failure-state.vue';
import { collectionConfigurationPath, isAdminUser, readApiFailure } from '../shared/failure.ts';
import type { ApiFailure, FailureStores } from '../shared/failure.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { notifyToast } from '../interface/actions.ts';
import type { StoresLike } from '../interface/actions.ts';
import {
	AdvancedSettingsError,
	advancedPassesSummary,
	advancedSaveState,
	advancedSettingsDirty,
	advancedSettingsForm,
	canSaveAdvancedSettings,
	CollectionDocumentError,
	dedupeLayoutsById,
	exceedsBatchCeiling,
	loadAdvancedSettings,
	loadBatchLimit,
	requestCollectionDocument,
	saveAdvancedSettings,
	triggerDownload,
} from './actions.ts';
import type {
	AdvancedPasses,
	AdvancedSettings,
	CollectionApiClient,
	CollectionDocumentOutput,
} from './actions.ts';

/**
 * The five optimizer passes as the panel lists them, in the order the engine reads them (S33).
 */
const ADVANCED_PASSES: readonly { field: keyof AdvancedPasses; key: MessageKey }[] = [
	{ field: 'objectStreams', key: 'layout.pdf.advanced.pass_object_streams' },
	{ field: 'dedup', key: 'layout.pdf.advanced.pass_dedup' },
	{ field: 'recompressImages', key: 'layout.pdf.advanced.pass_recompress_images' },
	{ field: 'compressStreams', key: 'layout.pdf.advanced.pass_compress_streams' },
	{ field: 'subsetFonts', key: 'layout.pdf.advanced.pass_subset_fonts' },
];

export default defineComponent({
	components: { FailureState },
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
		const busy = ref<CollectionDocumentOutput | null>(null);
		const error = ref('');
		const failure = ref<ApiFailure | null>(null);
		/** The output of the failed download, which retry and "download the others" repeat. */
		const failedOutput = ref<CollectionDocumentOutput>('merged');
		/** The ids the failed download sent, which is what its details and retry refer to. */
		const failedIds = ref<string[]>([]);
		let runRequestId = 0;
		/** Cancels the download in flight when its context or the component goes away (S18). */
		let runController: AbortController | null = null;
		const advancedSettings = ref<AdvancedSettings>(advancedSettingsForm(null));
		const advancedBaseline = ref<AdvancedSettings>(advancedSettingsForm(null));
		const advancedLoading = ref(true);
		const advancedAvailable = ref(false);
		const advancedPending = ref(false);
		const advancedError = ref('');
		const advancedSaved = ref(false);
		let advancedToken = 0;
		const advancedLoadedOnce = ref(false);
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
		const admin = computed(() => isAdminUser(stores as FailureStores));
		const configurationLink = computed(() => collectionConfigurationPath(String(props.collection)));
		const templateId = computed(() => (collectionInfo.value?.meta as Record<string, string | number> | null | undefined)?.[COLLECTION_TEMPLATE_FIELD] ?? null);
		const selectedIds = computed(() =>
			(Array.isArray(props.selection) ? props.selection : [])
				.map((key) => String(key).trim())
				.filter((key) => key !== ''),
		);
		const batchLimit = ref(MAX_BATCH_RECORDS);
		const overCeiling = computed(() => exceedsBatchCeiling(selectedIds.value.length, batchLimit.value));
		onMounted(async () => {
			batchLimit.value = await loadBatchLimit(api as unknown as CollectionApiClient);
		});

		// A collection or selection change invalidates any in-flight download and clears its
		// busy state so a late result or finally from the old context cannot win.
		watch(
			() => [visible.value, props.collection] as const,
			() => {
				runRequestId += 1;
				runController?.abort();
				busy.value = null;
				error.value = '';
			},
			{ immediate: true, flush: 'sync' },
		);

		watch(selectedIds, () => {
			runRequestId += 1;
			runController?.abort();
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

		const statusLine = computed(() => {
			if (busy.value !== null) return ui('interface.generating_pdf');

			const count = selectedIds.value.length;

			if (count === 0) return ui('layout.pdf.hint');

			return ui(count === 1 ? 'layout.pdf.status_single' : 'layout.pdf.status_many', { count });
		});
		const zipNeedsMore = computed(() => selectedIds.value.length < 2);
		const saveState = computed(() => advancedSaveState({
			pending: advancedPending.value,
			dirty: advancedDirty.value,
			saved: advancedSaved.value,
		}));
		// "Saved" holds until the next edit, so it is cleared by the edit and not by a timer.
		watch(advancedSettings, () => {
			advancedSaved.value = false;
		}, { deep: true });
		// Before the first load there is nothing to report beyond who the settings affect.
		const subtitleState = computed(() => (advancedLoading.value || !advancedAvailable.value ? '' : saveState.value));
		const subtitle = computed(() => {
			if (!advancedLoading.value && !advancedAvailable.value) return ui('layout.pdf.advanced.unavailable_short');

			const scope = ui('layout.pdf.advanced.for_all');

			return subtitleState.value === '' ? scope : `${scope} · ${ui(`layout.pdf.advanced.state_${subtitleState.value}`)}`;
		});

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
				advancedSaved.value = true;
			} catch (cause) {
				const status = cause instanceof AdvancedSettingsError ? cause.status : apiFailureStatus(cause);
				const serverMessage = cause instanceof AdvancedSettingsError
					? cause.serverMessage
					: await extractApiErrorMessage(cause);
				// A refused write answers with the API's own text, which names internal tables (S18).
				const base = (status === 403 ? null : serverMessage) ?? ui('layout.pdf.advanced.save_failed');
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
			runController?.abort();
			advancedToken += 1;
			busy.value = null;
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

		/** `ids` narrows one download to the readable records; the table selection is not touched. */
		async function run(output: CollectionDocumentOutput, ids: string[] = selectedIds.value): Promise<void> {
			if (!canRun(output) || !props.collection) return;

			const requestId = ++runRequestId;
			runController = new AbortController();
			busy.value = output;
			error.value = '';
			failure.value = null;
			notifyToast(stores, 'PDF Studio', ui('interface.generating_pdf'), 'warning');

			try {
				const result = await requestCollectionDocument(api as unknown as CollectionApiClient, {
					collection: props.collection,
					ids,
					output,
					locale,
					signal: runController.signal,
				});
				if (requestId !== runRequestId) return;
				notifyToast(stores, 'PDF Studio', ui('interface.downloaded', { filename: result.filename }), 'success');
				triggerDownload(result.blob, result.filename);
			} catch (cause) {
				if (requestId !== runRequestId) return;
				const status = cause instanceof CollectionDocumentError ? cause.status : apiFailureStatus(cause);
				const serverMessage = cause instanceof CollectionDocumentError ? cause.serverMessage : await extractApiErrorMessage(cause);
				if (requestId !== runRequestId) return;
				const read = await readApiFailure(cause instanceof CollectionDocumentError ? cause.cause : cause);
				if (requestId !== runRequestId) return;
				failure.value = read;
				failedOutput.value = output;
				failedIds.value = ids;
				const base = serverMessage ?? ui('layout.pdf.failed');
				error.value = status === 404 ? `${base} ${ui('interface.refresh_advisory')}` : base;
				notifyToast(stores, 'PDF Studio', error.value, 'error');
			} finally {
				if (requestId === runRequestId) busy.value = null;
			}
		}

		function downloadOthers(ids: string[]): void {
			void run(failedOutput.value, ids);
		}

		return {
			failure,
			failedOutput,
			failedIds,
			downloadOthers,
			admin,
			configurationLink,
			templateId,
			instanceId,
			batchLimit,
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
			statusLine,
			zipNeedsMore,
			saveState,
			subtitle,
			subtitleState,
			advancedSettings,
			activePassesSummary,
			advancedLoading,
			advancedAvailable,
			advancedPending,
			advancedError,
			advancedSaveAllowed,
			saveAdvanced,
			onAdvancedToggle,
			sectionRoot,
		};
	},
});
</script>

<style scoped>
/* Secondary text stays on the foreground token: the subdued one is too faint on Directus 12 (S18). */
.pdf-collection-sidebar {
	--pdf-muted: color-mix(in srgb, var(--theme--foreground, #18202a) 85%, transparent);
	--pdf-line: color-mix(in srgb, var(--theme--foreground, #18202a) 30%, transparent);
	--pdf-radius: var(--theme--border-radius, 6px);
	--pdf-primary: var(--theme--primary, #6644ff);
	border-block: var(--theme--sidebar--section--border-width, 1px) solid var(--theme--sidebar--section--border-color, var(--theme--border-color, #e4e7ec));
	color: var(--theme--foreground, #18202a);
	font-size: 0.875rem;
}

p {
	margin: 0;
}

summary {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	min-height: 3rem;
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
	font-size: 0.875rem;
}

.pdf-section-chevron,
.pdf-passes-chevron {
	flex: 0 0 auto;
	inline-size: 1.25rem;
	block-size: 1.25rem;
	transition: transform var(--fast, 125ms) var(--transition, ease);
}

details[open] > summary > .pdf-section-chevron,
details[open] > summary > .pdf-passes-chevron {
	transform: rotate(-90deg);
}

.pdf-section-body {
	display: flex;
	flex-direction: column;
	gap: 0.625rem;
	padding: 0.25rem 1.25rem 1.25rem;
}

.pdf-status {
	font-weight: 600;
}

.pdf-hint {
	color: var(--pdf-muted);
}

.pdf-note,
.pdf-warning {
	padding: 0.5rem 0.625rem;
	border-radius: var(--pdf-radius);
	background: color-mix(in srgb, var(--pdf-primary) 14%, transparent);
	font-weight: 600;
}

.pdf-warning {
	background: color-mix(in srgb, var(--theme--warning, #ffa439) 18%, transparent);
}

/* S20: Directus draws the controls; these rules only keep 44px targets and unclipped labels. */
.pdf-action :deep(.button) {
	block-size: auto;
	min-block-size: 2.75rem;
	padding-block: 0.375rem;
}

.pdf-action :deep(.content),
.pdf-color-option :deep(.label.type-text:not(:empty)),
.pdf-optimize :deep(.label.type-text:not(:empty)),
.pdf-advanced-option :deep(.label.type-text:not(:empty)) {
	white-space: normal;
}

summary:focus-visible {
	outline: 3px solid var(--pdf-primary);
	outline-offset: 2px;
}

.pdf-advanced-divider {
	inline-size: 100%;
	margin: 0.25rem 0 0;
	border: 0;
	border-block-start: 1px solid var(--theme--border-color, #e4e7ec);
}

.pdf-advanced summary {
	min-height: 3rem;
	padding-inline: 0;
	gap: 0.5rem;
}

.pdf-advanced-heading {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-inline-size: 0;
}

.pdf-advanced-subtitle {
	color: var(--pdf-muted);
	font-size: 0.8125rem;
	font-weight: 500;
}

.pdf-advanced-subtitle.is-dirty,
.pdf-save-state.is-dirty {
	color: color-mix(in srgb, var(--theme--warning, #ffa439) 20%, var(--theme--foreground, #18202a));
}

.pdf-advanced-subtitle.is-saved,
.pdf-save-state.is-saved {
	color: color-mix(in srgb, var(--theme--success, #2ecda7) 40%, var(--theme--foreground, #18202a));
}

.pdf-advanced .pdf-section-body {
	padding: 0.25rem 0 0;
}

.pdf-advanced-group {
	min-inline-size: 0;
	margin: 0;
	padding: 0;
	border: 0;
}

.pdf-advanced-group legend {
	padding: 0 0 0.25rem;
	font-weight: 700;
}

.pdf-color-options {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.25rem;
}

.pdf-color-option {
	min-inline-size: 0;
	min-block-size: 2.75rem;
}

.pdf-optimize {
	min-block-size: 2.75rem;
}

.pdf-advanced-passes {
	border: 1px solid var(--pdf-line);
	border-radius: var(--pdf-radius);
}

.pdf-advanced .pdf-passes-summary {
	min-height: 2.75rem;
	padding-inline: 0.625rem;
}

.pdf-passes-title {
	flex: 1;
	min-inline-size: 0;
}

.pdf-passes-count {
	color: var(--pdf-muted);
	font-weight: 500;
	white-space: nowrap;
}

.pdf-passes-body {
	padding: 0 0.625rem 0.375rem;
	border-block-start: 1px solid var(--pdf-line);
}

.pdf-advanced-option {
	inline-size: 100%;
	min-block-size: 2.75rem;
}

.pdf-save-row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 0.625rem;
}

.pdf-save-state {
	color: var(--pdf-muted);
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

@media (prefers-reduced-motion: reduce) {
	.pdf-section-chevron,
	.pdf-passes-chevron {
		transition: none;
	}
}
</style>
