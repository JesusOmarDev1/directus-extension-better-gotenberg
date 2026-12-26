import type { DataPort } from '../../../generate/types.ts';

/** One MCP tool. Every tool is read only: it answers data and writes nothing (S2). */
export type McpTool = {
	name: string;
	title: string;
	description: string;
	/** Reads through `data` carry the requester's accountability; the result is sent as JSON. */
	run(data: DataPort): Promise<unknown>;
};
