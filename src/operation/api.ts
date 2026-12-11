import { defineOperationApi } from '@directus/extensions-sdk';

import { runFlowOperation } from './handler.ts';
import type { FlowOperationContext, FlowOperationOptions, FlowOperationResult } from './handler.ts';

/**
 * The Flow operation entry.
 *
 * This file only adapts the host signature to `runFlowOperation`, which owns the
 * behaviour and is tested with ports. The handler receives the trigger's
 * accountability, so every read and the upload are permission checked by Directus.
 */
export type GenerateOptions = FlowOperationOptions;

export default defineOperationApi<GenerateOptions>({
	id: 'pdf-studio-generate',
	handler: (options, context) =>
		runFlowOperation(options, context as unknown as FlowOperationContext) as Promise<FlowOperationResult>,
});
