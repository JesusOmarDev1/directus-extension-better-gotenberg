import { engineFailed } from './diagnostics.ts';
import { createDocumentComposer } from './document.ts';
import { loadFonts, referencedFonts } from './fonts.ts';
import { generate } from './pipeline.ts';
import { withConversionSlot } from './slots.ts';
import { loadTemplate, loadTheme } from './template.ts';
import type { FontsDependencies } from './pipeline.ts';
import type { HttpPort } from './gotenberg.ts';
import type { DataPort } from './types.ts';

/**
 * An unsaved template, checked and rendered by the same pipeline as a saved one: the draft
 * is a `DataPort` that answers it as the collection's assigned template. Every other read
 * stays the requester's, and nothing is written.
 */

export type Draft = {
	collection: string;
	body: string;
	css?: string | null;
	theme?: string | number | null;
	language?: string | null;
};

export type DraftDependencies = {
	data: DataPort;
	http: HttpPort;
	fonts: FontsDependencies | null;
	signal?: AbortSignal;
};

const DRAFT_ID = 'draft';

function draftPort(data: DataPort, draft: Draft): DataPort {
	return {
		...data,
		// No optimizer or color stage: they change no layout, and a preview needs neither.
		async readSettings() {
			const row = await data.readSettings();

			return row && { ...row, optimize: false, color_mode: null };
		},
		readCollectionTemplate: async () => ({ state: 'assigned', templateId: DRAFT_ID }),
		// A draft is a body and its CSS: no password, watermark, logo, header or footer.
		readTemplateById: async () => ({
			id: DRAFT_ID,
			html: draft.body,
			header_html: null,
			footer_html: null,
			css: draft.css ?? null,
			theme: draft.theme ?? null,
			logo: null,
		}),
	};
}

function run(draft: Draft, id: string, dependencies: DraftDependencies, http: HttpPort) {
	return generate(
		{ collection: draft.collection, ids: [id], language: draft.language ?? null, output: 'preview' },
		{ data: draftPort(dependencies.data, draft), http, fonts: dependencies.fonts, signal: dependencies.signal },
	);
}

/** Stands for the engine: a run that gets this far has nothing left to refuse. */
const noEngine: HttpPort = async () => ({ status: 200, ok: true, traceId: null, bytes: new TextEncoder().encode('%PDF-'), message: '' });

/**
 * Every independent problem of a draft, found by the functions generation itself uses:
 * the theme, the stylesheets, and one run of the pipeline that stops before the engine.
 * Without a record only the template is loaded, so no field is checked.
 */
export async function checkDraft(draft: Draft, id: string | null, dependencies: DraftDependencies): Promise<unknown[]> {
	const problems = new Map<string, unknown>();
	const attempt = async <T>(step: () => T | Promise<T>): Promise<T | null> => {
		try {
			return await step();
		} catch (error) {
			if (dependencies.signal?.aborted) throw error;

			// The same refusal twice is one problem; the run's, which comes last, has a position.
			problems.set(error instanceof Error ? error.message : String(error), error);

			return null;
		}
	};
	const theme = await attempt(() => loadTheme(dependencies.data, draft.theme));
	const themeCss = theme?.css ?? null;
	const templateCss = draft.css ?? null;
	const fonts = dependencies.fonts ? await loadFonts(dependencies.fonts.fs, { root: dependencies.fonts.root }) : [];

	await attempt(() =>
		createDocumentComposer({ templateCss, themeCss, fonts: referencedFonts(fonts, [templateCss, themeCss]) })({ renderedHtml: '' }),
	);
	await attempt<unknown>(() =>
		id === null
			? loadTemplate(draftPort(dependencies.data, draft), { collection: draft.collection })
			: run(draft, id, dependencies, noEngine),
	);

	return [...problems.values()];
}

/**
 * Converts the draft to its real PDF, as generation would, and rasterizes one page of it
 * inside a conversion slot.
 */
export async function previewDraft(draft: Draft, id: string, page: number, dependencies: DraftDependencies) {
	const { bytes } = await run(draft, id, dependencies, dependencies.http);
	// PDFium is loaded on the first preview, never at startup.
	const { rasterizePage } = await import('./raster.ts');

	return withConversionSlot(dependencies.signal, () =>
		rasterizePage(bytes, page, { signal: dependencies.signal }).catch((error: unknown) => {
			if (dependencies.signal?.aborted) throw error;

			// Corrupt or encrypted bytes from the engine, or a page too complex to draw in time.
			throw engineFailed(`The page could not be drawn: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}.`);
		}),
	);
}
