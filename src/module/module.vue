<template>
	<private-view title="Generador de PDFs">
		<div class="pdf-generator-shell">
			<p v-if="state === 'checking'">Verificando la disponibilidad del generador…</p>
			<p v-else-if="state === 'unavailable'">
				El generador de PDFs no está disponible. Consultá al administrador de la instancia.
			</p>
			<p v-else>La generación de PDFs todavía no está implementada en esta base.</p>
		</div>
	</private-view>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useApi } from '@directus/extensions-sdk';

const api = useApi();
const state = ref<'checking' | 'ready' | 'unavailable'>('checking');

onMounted(async () => {
	try {
		await api.get('/pdf-render/status');
		state.value = 'ready';
	} catch {
		state.value = 'unavailable';
	}
});
</script>

<style scoped>
.pdf-generator-shell {
	padding: var(--content-padding);
}
</style>
