<script setup lang="ts">
import { computed } from 'vue';

/**
 * A file icon: a page outline with the extension on a band in the type's color.
 *
 * It is always hidden from assistive technology: it sits beside the template name, which
 * already labels the row, and an "PDF file" prefix would be repeated in every radio's name.
 */
const props = withDefaults(defineProps<{ type: string; size?: number }>(), { size: 40 });

const KINDS: Record<string, string> = {
	pdf: 'pdf',
	jpg: 'photo',
	jpeg: 'photo',
	gif: 'photo',
	webp: 'photo',
	avif: 'photo',
	png: 'graphic',
	svg: 'graphic',
};

/** Label height, and the widest the band may be, in the 24 unit box. */
const FONT = 5.76;
const MAX_WIDTH = 22.8;

const extension = computed(() => props.type.toLowerCase());
const kind = computed(() => KINDS[extension.value] ?? 'other');
const label = computed(() => extension.value.toUpperCase());
/** An estimate of the uppercase text width; SVG cannot measure it before it paints. */
const textWidth = computed(() => label.value.length * FONT * 0.66);
const bandWidth = computed(() => Math.min(MAX_WIDTH, textWidth.value + 3.2));
</script>

<template>
	<svg class="pdf-file-icon" :class="`pdf-file-icon--${kind}`" :width="size" :height="size" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
		<path class="pdf-file-icon-page" vector-effect="non-scaling-stroke" d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7.586a2 2 0 0 1 1.414.586l4.414 4.414A2 2 0 0 1 20 8.414V20a2 2 0 0 1-2 2Z" />
		<path class="pdf-file-icon-fold" vector-effect="non-scaling-stroke" d="M14 2v5a1 1 0 0 0 1 1h5" />
		<template v-if="label !== ''">
			<rect class="pdf-file-icon-band" x="1.2" y="10.8" :width="bandWidth" height="8.4" rx="2.4" />
			<text
				class="pdf-file-icon-label"
				:x="1.2 + bandWidth / 2"
				y="15"
				:font-size="FONT"
				text-anchor="middle"
				dominant-baseline="central"
				:textLength="textWidth > bandWidth - 2 ? bandWidth - 2 : undefined"
				lengthAdjust="spacingAndGlyphs"
			>{{ label }}</text>
		</template>
	</svg>
</template>

<style scoped>
.pdf-file-icon { display: block; flex: none; }
.pdf-file-icon-page { fill: var(--theme--background, #fff); stroke: var(--theme--foreground-subdued, #596579); stroke-opacity: 0.4; stroke-width: 1px; stroke-linejoin: round; }
.pdf-file-icon-fold { fill: none; stroke: var(--theme--foreground-subdued, #596579); stroke-opacity: 0.4; stroke-width: 1px; stroke-linejoin: round; stroke-linecap: round; }
.pdf-file-icon-band { fill: #6b7280; }
.pdf-file-icon-label { fill: #fff; font-family: var(--theme--fonts--sans--font-family, system-ui, sans-serif); font-weight: 500; }
.pdf-file-icon--pdf .pdf-file-icon-band { fill: #ea580c; }
.pdf-file-icon--photo .pdf-file-icon-band { fill: #7c3aed; }
.pdf-file-icon--graphic .pdf-file-icon-band { fill: #eab308; }
.pdf-file-icon--graphic .pdf-file-icon-label { fill: #422006; }
</style>
