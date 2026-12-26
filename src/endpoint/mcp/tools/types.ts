import type { DataPort } from '../../../generate/types.ts';
import type { HttpPort } from '../../../generate/gotenberg.ts';
import type { FontsDependencies } from '../../../generate/pipeline.ts';

export type McpContext = {
	/** Reads carry the requester's accountability. */
	data: DataPort;
	http: HttpPort;
	fonts: FontsDependencies | null;
	/** Aborted when the client disconnects. */
	signal: AbortSignal;
	/** A stable code and a message for one failure, never a stack. */
	describeError(error: unknown): string;
};

export type McpAnswer = {
	content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
	isError?: boolean;
};

/** One MCP tool. Every tool is read only and writes nothing (S2). */
export type McpTool = {
	name: string;
	title: string;
	description: string;
	/** The JSON Schema of each argument; any other argument is refused. */
	input: Record<string, Record<string, unknown>>;
	required?: string[];
	run(args: Record<string, unknown>, context: McpContext): Promise<McpAnswer>;
};

export const textAnswer = (text: string, isError = false): McpAnswer => ({
	content: [{ type: 'text', text }],
	...(isError && { isError }),
});
