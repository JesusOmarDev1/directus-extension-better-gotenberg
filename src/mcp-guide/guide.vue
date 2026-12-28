<template>
	<div class="mcp-guide">
		<v-notice type="info">
			<div>
				<p>{{ ui('mcp_guide.about') }}</p>
				<p>{{ ui('mcp_guide.saving') }}</p>
			</div>
		</v-notice>
		<v-notice v-if="off" type="warning">{{ ui('mcp_guide.off') }}</v-notice>
		<p>{{ ui('mcp_guide.token', { url: base }) }}</p>

		<v-tabs v-model="tab">
			<v-tab v-for="agent in agents" :key="agent.id" :value="agent.id">
				<span class="mcp-logo" :class="{ 'mcp-logo-mono': agent.mono }" :style="{ '--mcp-logo': agent.image }" aria-hidden="true" />
				{{ agent.label }}
			</v-tab>
		</v-tabs>
		<v-tabs-items v-model="tab">
			<v-tab-item v-for="agent in agents" :key="agent.id" :value="agent.id">
				<div class="mcp-agent">
					<p>{{ ui(`mcp_guide.${agent.id}.intro`) }}</p>
					<div class="mcp-file">
						<strong>{{ agent.file }}</strong>
						<v-button small secondary @click="copy(agent, $event)">
							<v-icon :name="copied === agent.id ? 'check' : 'content_copy'" left small aria-hidden="true" />
							{{ ui(copied === agent.id ? 'mcp_guide.copied' : 'mcp_guide.copy') }}
						</v-button>
					</div>
					<div class="mcp-code">
						<interface-input-code :value="agent.code" :language="agent.language" line-number line-wrapping disabled non-editable />
					</div>
					<p>{{ ui(`mcp_guide.${agent.id}.check`) }}</p>
					<a :href="agent.docs" target="_blank" rel="noopener noreferrer">{{ ui('mcp_guide.docs', { agent: agent.label }) }}</a>
				</div>
			</v-tab-item>
		</v-tabs-items>
		<p role="status" :class="{ 'mcp-hidden': !manual }">{{ status }}</p>
	</div>
</template>

<script lang="ts">
import { computed, defineComponent, inject, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { AGENTS, agentConfig, studioBaseUrl } from './config.ts';
import type { AgentId } from './config.ts';
import { LOGOS } from './logos.ts';
import { resolveLocale, t } from '../shared/i18n/index.ts';
import type { MessageKey, MessageParams } from '../shared/i18n/index.ts';

export default defineComponent({
	setup() {
		const documentLanguage = typeof document === 'undefined' ? null : document.documentElement.lang;
		const locale = resolveLocale(documentLanguage || (typeof navigator === 'undefined' ? null : navigator.language));
		const ui = (key: MessageKey, params?: MessageParams): string => t(locale, key, params);

		// The live values of the form this field belongs to, edits included.
		const values = inject<Ref<Record<string, unknown>>>('values', ref({}));
		const off = computed(() => values.value.mcp_enabled !== true);

		const base = studioBaseUrl(window.location.href);
		const agents = AGENTS.map((agent) => ({
			...agent,
			...agentConfig(agent.id),
			mono: LOGOS[agent.id].mono,
			image: `url("data:image/svg+xml,${encodeURIComponent(LOGOS[agent.id].svg)}")`,
		}));

		const tab = ref<AgentId[]>(['claude']);
		const copied = ref<AgentId | null>(null);
		const manual = ref(false);
		const status = computed(() => {
			if (manual.value) return ui('mcp_guide.copy_manually');

			return copied.value === null ? '' : ui('mcp_guide.copied');
		});

		watch(tab, () => {
			copied.value = null;
			manual.value = false;
		});

		/** A browser without clipboard access gets the code selected instead. */
		async function copy(agent: { id: AgentId; code: string }, event: Event): Promise<void> {
			const panel = (event.target as HTMLElement).closest('.mcp-agent');

			copied.value = null;
			manual.value = false;

			try {
				await navigator.clipboard.writeText(agent.code);
				copied.value = agent.id;
			} catch {
				const block = panel?.querySelector('.CodeMirror-code');

				if (block) window.getSelection()?.selectAllChildren(block);
				manual.value = true;
			}
		}

		return { ui, off, base, agents, tab, copied, manual, status, copy };
	},
});
</script>

<style scoped>
.mcp-guide, .mcp-agent { display: flex; flex-direction: column; gap: 0.75rem; min-inline-size: 0; }
.mcp-agent { padding-block-start: 0.75rem; }
/* Six tabs do not fit a phone in one row. */
.mcp-guide :deep(.v-tabs) { display: flex; flex-wrap: wrap; }
.mcp-guide :deep(.v-tab) { white-space: nowrap; }
.mcp-logo { flex: none; inline-size: 1rem; block-size: 1rem; margin-inline-end: 0.375rem; background: var(--mcp-logo) center / contain no-repeat; }
.mcp-logo-mono { background: none; background-color: currentColor; mask: var(--mcp-logo) center / contain no-repeat; }
.mcp-guide p { margin: 0; }
.mcp-file { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
.mcp-file strong { font-family: var(--theme--fonts--monospace--font-family, monospace); overflow-wrap: anywhere; }
.mcp-code { min-inline-size: 0; }
.mcp-guide a { color: var(--theme--primary); text-decoration: underline; }
.mcp-hidden { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
