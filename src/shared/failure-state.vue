<template>
	<div class="pdf-failure" :class="{ compact }" role="alert">
		<v-notice v-if="compact" :type="type">
			<div class="pdf-failure-text">
				<strong>{{ title }}</strong>
				<span>{{ text }}</span>
				<span>{{ message }}</span>
			</div>
		</v-notice>
		<v-info v-else :type="type" icon="error" :title="title" center>
			<span class="pdf-failure-line">{{ text }}</span>
			<span class="pdf-failure-line">{{ message }}</span>
		</v-info>
		<div class="pdf-failure-actions">
			<v-button v-if="plan.remaining.length > 0" :full-width="compact" @click="$emit('exclude', plan.remaining)">
				{{ ui('failure.download_others', { count: plan.remaining.length }) }}
			</v-button>
			<v-button v-if="retry" :class="retryClass" :full-width="compact" @click="$emit('retry')">
				<v-icon name="refresh" left small aria-hidden="true" />{{ ui('interface.retry') }}
			</v-button>
			<v-button v-for="link in plan.links" :key="link.to" :full-width="compact" secondary :to="link.to">
				{{ ui(link.label) }}
			</v-button>
			<v-button v-if="url" :full-width="compact" secondary :href="url">
				<v-icon name="open_in_new" left small aria-hidden="true" />{{ ui('failure.report_error') }}
			</v-button>
			<v-button :full-width="compact" secondary @click="copy">
				<v-icon name="content_copy" left small aria-hidden="true" />{{ ui(copyKey) }}
			</v-button>
		</div>
		<details ref="details" class="pdf-failure-details">
			<summary>{{ ui('failure.details') }}</summary>
			<pre ref="reportBlock" tabindex="0">{{ report }}</pre>
		</details>
	</div>
</template>

<script lang="ts">
import { useStores } from '@directus/extensions-sdk';
import { computed, defineComponent, ref, watch } from 'vue';
import type { PropType } from 'vue';
import { failurePlan, failureReport, isAdminUser, reportUrl } from './failure.ts';
import type { ApiFailure, FailureStores } from './failure.ts';
import { resolveLocale, t } from './i18n/index.ts';
import type { MessageKey, MessageParams } from './i18n/index.ts';

/** The next step for one failed generation (S24); the caller owns what retry and exclude do. */
export default defineComponent({
	props: {
		failure: { type: Object as PropType<ApiFailure>, required: true },
		/** The message the entry already shows, localized by the endpoint. */
		message: { type: String, required: true },
		collection: { type: String, required: true },
		ids: { type: Array as PropType<string[]>, required: true },
		templateId: { type: [String, Number], default: null },
		/** The sidebar layout: a notice with full-width buttons, and retry only when it helps. */
		compact: { type: Boolean, default: false },
		retryClass: { type: String, default: null },
	},
	emits: ['retry', 'exclude'],
	setup(props) {
		const stores = useStores() as unknown as FailureStores;
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);
		const admin = computed(() => isAdminUser(stores));
		const url = computed(() => reportUrl(stores));
		const plan = computed(() => failurePlan({
			failure: props.failure,
			admin: admin.value,
			collection: props.collection,
			templateId: props.templateId,
			selected: props.ids,
		}));
		const title = computed(() => ui(plan.value.titleKey));
		const text = computed(() => ui(plan.value.textKey));
		const type = computed(() => (props.failure.code === null || props.failure.code === 'PDF_STUDIO_INTERNAL_ERROR' ? 'danger' : 'warning'));
		// The dialog always offered Retry; the narrow sidebar keeps it for transient failures.
		const retry = computed(() => !props.compact || plan.value.retry);
		const report = computed(() => failureReport({
			locale,
			failure: props.failure,
			collection: props.collection,
			ids: props.ids,
			page: typeof location === 'undefined' ? '' : location.pathname,
		}));
		const copyKey = ref<MessageKey>('failure.copy');
		const details = ref<HTMLDetailsElement | null>(null);
		const reportBlock = ref<HTMLElement | null>(null);

		watch(() => props.failure, () => {
			copyKey.value = 'failure.copy';
		});

		/** A browser without clipboard access gets the text opened and selected instead. */
		async function copy(): Promise<void> {
			try {
				await navigator.clipboard.writeText(report.value);
				copyKey.value = 'failure.copied';
			} catch {
				if (details.value) details.value.open = true;
				if (reportBlock.value) window.getSelection()?.selectAllChildren(reportBlock.value);
				copyKey.value = 'failure.copy_manually';
			}
		}

		return { ui, url, plan, title, text, type, retry, report, copy, copyKey, details, reportBlock };
	},
});
</script>

<style scoped>
.pdf-failure { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; inline-size: min(30rem, 100%); max-block-size: 100%; overflow: auto; margin: auto; text-align: center; }
.pdf-failure.compact { align-items: stretch; inline-size: 100%; text-align: start; }
.pdf-failure-text { display: flex; flex-direction: column; gap: 0.25rem; min-inline-size: 0; overflow-wrap: anywhere; }
.pdf-failure-line { display: block; overflow-wrap: anywhere; }
.pdf-failure-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.5rem; }
.pdf-failure.compact .pdf-failure-actions { flex-direction: column; }
.pdf-failure :deep(.button) { block-size: auto; min-block-size: 2.75rem; padding-block: 0.375rem; }
.pdf-failure :deep(.content) { white-space: normal; }
.pdf-failure-details { inline-size: 100%; text-align: start; }
.pdf-failure-details summary { min-block-size: 2.75rem; display: flex; align-items: center; justify-content: center; cursor: pointer; font-weight: 600; }
.pdf-failure-details pre { margin: 0; padding: 0.75rem; max-block-size: 14rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: var(--theme--border-radius, 6px); background: var(--theme--background-normal, #f0f4f9); font-size: 0.75rem; user-select: all; }
</style>
