import { readFileSync, readdirSync } from 'node:fs';

export type Topic = { file: string; text: string };

/**
 * The template skill, by topic. It is the only copy of the text: the build inlines what
 * this reads (see `extension.config.js`), and unbuilt code reads the files.
 */
export function readSkill(root: URL): Record<string, Topic> {
	const files = ['SKILL.md', ...readdirSync(new URL('references/', root)).sort().map((name) => `references/${name}`)];

	return Object.fromEntries(files.map((file) => [
		file === 'SKILL.md' ? 'overview' : file.replace(/^references\/|\.md$/g, ''),
		{ file, text: readFileSync(new URL(file, root), 'utf8') },
	]));
}
